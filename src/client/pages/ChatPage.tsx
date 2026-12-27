import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ReceiptText, X } from 'lucide-react';
import { api, ApiError, formatRupees, getStoredToken } from '../api.ts';
import { Composer } from '../components/Composer.tsx';
import { ConfirmStub } from '../components/ConfirmStub.tsx';
import { HoldStamp } from '../components/HoldStamp.tsx';
import { OptionRow } from '../components/OptionRow.tsx';
import { Rail } from '../components/Rail.tsx';
import { Ticket } from '../components/Ticket.tsx';
import { Tiffin } from '../components/Tiffin.tsx';
import type {
  BlockedHold,
  CartView,
  ContextualSuggestionResponse,
  GenieChatResponse,
  GenieOption,
  OrderPreview,
  SafeDishSummary,
  SearchResultRestaurant,
  ToolChit,
  TrackedOrder,
  UserProfile,
} from '../types.ts';

interface ChatPageProps {
  user: UserProfile | null;
  onNavigate: (path: string) => void;
}

interface CounterMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  failed?: boolean;
  options?: GenieOption[];
  blockedHolds?: BlockedHold[];
}

interface ConflictPrompt {
  dishId: string;
  dishName: string;
  quantity: number;
}

const EMPTY_PROMPTS = [
  'Spicy veg under ₹300, no peanuts',
  'Show open kitchens near me',
  'Jain dinner under ₹400',
  'Top dosa or idli open now',
];

const ORDER_STATUS_ANNOUNCEMENTS: Record<string, string> = {
  ACCEPTED: 'Kitchen accepted your order and started prep.',
  PREPARING: 'Chef is preparing your order right now.',
  OUT_FOR_DELIVERY: 'Your tiffin is out for delivery.',
  DELIVERED: 'Your order has arrived. Enjoy your meal!',
  CANCELLED: 'Your order has been cancelled.',
};

function parseSseFrame(frame: string): { eventName: string; parsed: unknown } | null {
  const lines = frame.split('\n');
  let eventName = 'message';
  const dataLines: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  const dataRaw = dataLines.join('\n').trim();
  if (!dataRaw) return null;
  try {
    return { eventName, parsed: JSON.parse(dataRaw) as unknown };
  } catch {
    return null;
  }
}

async function sendChatTurn(
  payload: {
    message: string;
    history: Array<{ role: 'user' | 'assistant'; text: string }>;
    pendingConfirmationId: string | null;
    awaitingAmountConfirmation: boolean;
    sessionAllergens: string[];
  },
  callbacks: {
    onChit: (chit: ToolChit) => void;
    onTextDelta: (delta: string) => void;
  },
): Promise<GenieChatResponse> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'x-requested-with': 'TwiggyPass',
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  const res = await fetch('/api/chat?stream=1', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });

  const contentType = res.headers.get('content-type') ?? '';
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      error?: {
        code?: string;
        message?: string;
        nextStep?: string;
        next_step?: string;
        details?: Record<string, unknown>;
      };
    };
    throw new ApiError(
      res.status,
      errBody.error?.code ?? 'CHAT_ERROR',
      errBody.error?.message ?? `Chat failed (${res.status})`,
      errBody.error?.nextStep ?? errBody.error?.next_step,
      errBody.error?.details,
    );
  }

  if (contentType.includes('text/event-stream') && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResponse: GenieChatResponse | null = null;

    const processFrames = (frames: string[]) => {
      for (const frame of frames) {
        const decodedFrame = parseSseFrame(frame);
        if (!decodedFrame) continue;
        const { eventName, parsed } = decodedFrame;
        if (eventName === 'chit') {
          callbacks.onChit(parsed as ToolChit);
        } else if (eventName === 'text') {
          const delta = (parsed as { delta?: string }).delta;
          if (typeof delta === 'string' && delta.length > 0) {
            callbacks.onTextDelta(delta);
          }
        } else if (eventName === 'error') {
          const errPayload = parsed as {
            error?: { code?: string; message?: string; nextStep?: string; next_step?: string };
          };
          throw new ApiError(
            500,
            errPayload.error?.code ?? 'CHAT_ERROR',
            errPayload.error?.message ?? 'Genie encountered an error.',
            errPayload.error?.nextStep ?? errPayload.error?.next_step,
          );
        } else if (eventName === 'done') {
          finalResponse = parsed as GenieChatResponse;
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        const tail = decoder.decode();
        if (tail) buffer += tail;
        if (buffer.trim()) {
          processFrames(buffer.split(/\r?\n\r?\n/));
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      processFrames(frames);
    }

    if (finalResponse) return finalResponse;
    throw new Error('Incomplete response stream from Genie');
  }

  return (await res.json()) as GenieChatResponse;
}

export function ChatPage({ user, onNavigate }: ChatPageProps) {
  const initialCart: CartView = useMemo(
    () => ({
      restaurantId: null,
      restaurantName: null,
      lines: [],
      totalPaise: 0,
      constraints: {
        diet: user?.diet ?? 'veg',
        allergens: user?.allergens ?? [],
      },
    }),
    [user?.diet, user?.allergens],
  );

  const [cart, setCart] = useState<CartView>(initialCart);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [pendingConfirmationId, setPendingConfirmationId] = useState<string | null>(null);
  const [awaitingAmountConfirmation, setAwaitingAmountConfirmation] = useState(false);
  const [placedOrder, setPlacedOrder] = useState<TrackedOrder | null>(null);

  const [messages, setMessages] = useState<CounterMessage[]>([]);
  const [streamingText, setStreamingText] = useState<string>('');
  const [chits, setChits] = useState<ToolChit[]>([]);
  const [pendingChitLabel, setPendingChitLabel] = useState<string | null>(null);
  const [sessionAllergens, setSessionAllergens] = useState<string[]>([]);
  const [maxPriceRupees, setMaxPriceRupees] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<ContextualSuggestionResponse | null>(null);
  const [voiceOut, setVoiceOut] = useState(false);

  const [groupShareCode, setGroupShareCode] = useState<string | null>(null);
  const [groupBusy, setGroupBusy] = useState(false);

  const [busyChat, setBusyChat] = useState(false);
  const [busyCart, setBusyCart] = useState(false);
  const [actionError, setActionError] = useState<{ message: string; nextStep?: string } | null>(null);
  const [holdNotice, setHoldNotice] = useState<BlockedHold | null>(null);
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPrompt | null>(null);

  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseQuery, setBrowseQuery] = useState('');
  const [browseSort, setBrowseSort] = useState<'distance' | 'rating'>('distance');
  const [includeClosed, setIncludeClosed] = useState(false);
  const [browseBusy, setBrowseBusy] = useState(false);
  const [kitchens, setKitchens] = useState<SearchResultRestaurant[]>([]);
  const [selectedMenu, setSelectedMenu] = useState<{
    restaurantId: string;
    restaurantName: string;
    dishes: SafeDishSummary[];
  } | null>(null);

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const counterEndRef = useRef<HTMLDivElement | null>(null);
  const announcedOrderTiersRef = useRef<Set<string>>(new Set());

  const speakReply = useCallback(
    (text: string) => {
      if (!voiceOut || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'en-IN';
        window.speechSynthesis.speak(utter);
      } catch {
        // Ignore TTS playback block
      }
    },
    [voiceOut],
  );

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    setCart(initialCart);
  }, [initialCart]);

  const loadCart = useCallback(async () => {
    if (!user) return;
    try {
      const [cartRes, ordersRes, suggRes] = await Promise.all([
        api.getCart(),
        api.listOrders().catch(() => ({ orders: [] as TrackedOrder[] })),
        api.getSuggestions().catch(() => null),
      ]);
      setCart(cartRes.cart);
      if (cartRes.cart.activeConfirmation) {
        setPreview(cartRes.cart.activeConfirmation);
        setPendingConfirmationId(cartRes.cart.activeConfirmation.confirmationId);
        setAwaitingAmountConfirmation(cartRes.cart.activeConfirmation.requiresAmountConfirmation);
      } else {
        setPreview(null);
        setPendingConfirmationId(null);
        setAwaitingAmountConfirmation(false);
      }
      if (suggRes) {
        setSuggestions(suggRes);
      }
      const userAllergenSet = new Set(user.allergens.map((a) => a.toLowerCase()));
      const extraSessionAllergens = cartRes.cart.constraints.allergens.filter(
        (a) => !userAllergenSet.has(a.toLowerCase()),
      );
      if (extraSessionAllergens.length > 0) {
        setSessionAllergens(extraSessionAllergens);
      }
      const activeOrder = ordersRes.orders.find(
        (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED',
      );
      if (activeOrder) {
        announcedOrderTiersRef.current.add(`${activeOrder.orderId}:${activeOrder.status}`);
        setPlacedOrder(activeOrder);
      }
    } catch {
      // Initial cart fetch error will be surfaced on next interaction
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadCart();
    }
  }, [user, loadCart]);

  // G3: Subscribe to SSE /api/orders/:id/stream and push live status changes into chat
  useEffect(() => {
    const orderId = placedOrder?.orderId;
    const status = placedOrder?.status;
    if (!orderId || !status) return;
    if (status === 'DELIVERED' || status === 'CANCELLED') return;

    announcedOrderTiersRef.current.add(`${orderId}:${status}`);
    const abortCtrl = new AbortController();

    const connectOrderStream = async () => {
      const token = getStoredToken();
      const headers: Record<string, string> = { accept: 'text/event-stream' };
      if (token) headers.authorization = `Bearer ${token}`;

      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/stream`, {
          headers,
          credentials: 'same-origin',
          signal: abortCtrl.signal,
        });
        if (!res.ok || !res.body) return;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!abortCtrl.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const decodedFrame = parseSseFrame(frame);
            if (!decodedFrame || decodedFrame.eventName !== 'status') continue;
            const parsed = decodedFrame.parsed as { order?: TrackedOrder };
            const nextOrder = parsed.order;
            if (!nextOrder) continue;

            setPlacedOrder(nextOrder);
            const tierKey = `${nextOrder.orderId}:${nextOrder.status}`;
            if (!announcedOrderTiersRef.current.has(tierKey)) {
              announcedOrderTiersRef.current.add(tierKey);
              const note = ORDER_STATUS_ANNOUNCEMENTS[nextOrder.status];
              if (note) {
                const liveText = `Live order update (${nextOrder.orderId}): ${note} ETA ${nextOrder.etaMinutes} min.`;
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `live-${nextOrder.orderId}-${nextOrder.status}-${Date.now()}`,
                    role: 'assistant',
                    text: liveText,
                  },
                ]);
                speakReply(liveText);
              }
            }
          }
        }
      } catch {
        // Ignore aborted or transient SSE disconnect
      }
    };

    void connectOrderStream();
    return () => abortCtrl.abort();
  }, [placedOrder?.orderId, placedOrder?.status, speakReply]);

  useEffect(() => {
    counterEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, chits.length, streamingText]);

  if (!user) {
    return (
      <main className="mx-auto max-w-md px-4 py-12 text-center">
        <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-6">
          <p className="font-mono-pass text-xs text-[var(--ink-muted)]">KITCHEN PASS REQUIRED</p>
          <h1 className="mt-1 font-display text-2xl text-[var(--ink)]">Open your Kitchen Pass</h1>
          <p className="mt-2 text-sm text-[var(--ink-muted)]">
            Sign in or create a pass so the server can enforce your city, diet rule, and allergen exclusions.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/signup')}
              className="min-h-[44px] bg-[var(--ink)] px-5 py-2 text-sm font-semibold text-[var(--paper)] cursor-pointer"
            >
              Create Kitchen Pass
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/login')}
              className="min-h-[44px] border border-[var(--ink)] bg-[var(--paper)] px-5 py-2 text-sm font-semibold text-[var(--ink)] cursor-pointer"
            >
              Sign in
            </button>
          </div>
        </div>
      </main>
    );
  }

  const invalidatePreview = () => {
    setPreview(null);
    setPendingConfirmationId(null);
    setAwaitingAmountConfirmation(false);
  };

  const handleSend = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || busyChat) return;

    setActionError(null);
    setHoldNotice(null);
    setConflictPrompt(null);

    const userMsg: CounterMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
    };
    const nextHistory = [...messages, userMsg]
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setStreamingText('');
    setBusyChat(true);
    setPendingChitLabel('checking rail…');

    try {
      const response = await sendChatTurn(
        {
          message: clean,
          history: nextHistory.slice(0, -1),
          pendingConfirmationId,
          awaitingAmountConfirmation,
          sessionAllergens,
        },
        {
          onChit: (chit) => {
            setChits((prev) => (prev.some((c) => c.id === chit.id) ? prev : [...prev, chit]));
          },
          onTextDelta: (delta) => {
            setStreamingText((prev) => prev + delta);
          },
        },
      );

      if (response.chits.length > 0) {
        setChits((prev) => {
          const seen = new Set(prev.map((c) => c.id));
          const additions = response.chits.filter((c) => !seen.has(c.id));
          return [...prev, ...additions];
        });
      }

      setCart(response.cart);
      setPreview(response.preview);
      setPendingConfirmationId(response.pendingConfirmationId);
      setAwaitingAmountConfirmation(response.awaitingAmountConfirmation);
      if (response.placedOrder) {
        announcedOrderTiersRef.current.add(
          `${response.placedOrder.orderId}:${response.placedOrder.status}`,
        );
        setPlacedOrder(response.placedOrder);
      }
      if (response.sessionConstraints.excludeAllergens.length > 0) {
        setSessionAllergens((prev) =>
          Array.from(new Set([...prev, ...response.sessionConstraints.excludeAllergens])),
        );
      }
      if (response.sessionConstraints.maxPriceRupees !== undefined) {
        setMaxPriceRupees(response.sessionConstraints.maxPriceRupees);
      }

      const assistantMsg: CounterMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: response.reply,
        options: response.options,
        blockedHolds: response.blockedHolds,
      };
      setStreamingText('');
      setMessages((prev) => [...prev, assistantMsg]);
      speakReply(response.reply);
    } catch (err) {
      setStreamingText('');
      setMessages((prev) =>
        prev.map((m) => (m.id === userMsg.id ? { ...m, failed: true } : m)),
      );
      const message = err instanceof ApiError ? err.message : 'Unable to reach Genie right now.';
      setActionError({
        message,
        nextStep:
          err instanceof ApiError && err.nextStep
            ? err.nextStep
            : 'You can retry your message or browse open kitchens directly.',
      });
    } finally {
      setPendingChitLabel(null);
      setBusyChat(false);
    }
  };

  const handleAddDish = async (dishId: string, dishName: string, quantity: number, replaceCart = false) => {
    setBusyCart(true);
    setActionError(null);
    setHoldNotice(null);
    setConflictPrompt(null);
    try {
      const res = await api.addToCart({
        dishId,
        quantity,
        excludeAllergens: sessionAllergens,
        replaceCart,
      });
      setCart(res.cart);
      invalidatePreview();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CART_CONFLICT') {
        setConflictPrompt({ dishId, dishName, quantity });
      } else if (
        err instanceof ApiError &&
        (err.code === 'ALLERGEN_BLOCKED' ||
          err.code === 'DIET_BLOCKED' ||
          err.code === 'RESTAURANT_CLOSED')
      ) {
        setHoldNotice({
          dishId,
          dishName,
          code: err.code,
          reason: err.message,
          nextStep: err.nextStep ?? 'Pick another safe dish from an open kitchen.',
        });
      } else {
        setActionError({
          message: err instanceof ApiError ? err.message : 'Could not update ticket',
          nextStep: err instanceof ApiError ? err.nextStep : undefined,
        });
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handleSetQuantity = async (dishId: string, quantity: number) => {
    setBusyCart(true);
    setActionError(null);
    setHoldNotice(null);
    try {
      const res = await api.addToCart({
        dishId,
        quantity,
        excludeAllergens: sessionAllergens,
      });
      setCart(res.cart);
      invalidatePreview();
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Failed to update quantity',
        nextStep: err instanceof ApiError ? err.nextStep : undefined,
      });
    } finally {
      setBusyCart(false);
    }
  };

  const handlePreview = async () => {
    setBusyCart(true);
    setActionError(null);
    setHoldNotice(null);
    try {
      const res = await api.previewOrder();
      setPreview(res.preview);
      setPendingConfirmationId(res.preview.confirmationId);
      setAwaitingAmountConfirmation(res.preview.requiresAmountConfirmation);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'ALLERGEN_BLOCKED' ||
          err.code === 'DIET_BLOCKED' ||
          err.code === 'RESTAURANT_CLOSED')
      ) {
        setHoldNotice({
          code: err.code,
          reason: err.message,
          nextStep: err.nextStep ?? 'Update your ticket and preview again.',
        });
      } else {
        setActionError({
          message: err instanceof ApiError ? err.message : 'Could not generate order preview',
          nextStep: err instanceof ApiError ? err.nextStep : undefined,
        });
      }
    } finally {
      setBusyCart(false);
    }
  };

  const handleConfirmOrder = async (confirmAmountPaise?: number) => {
    if (!preview) return;
    setBusyCart(true);
    setActionError(null);
    try {
      const res = await api.placeOrder({
        confirmationId: preview.confirmationId,
        confirmAmountPaise,
      });
      setPlacedOrder(res.order);
      invalidatePreview();
      const updatedCart = await api.getCart();
      setCart(updatedCart.cart);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'CONFIRMATION_INVALID') {
        invalidatePreview();
      }
      setActionError({
        message: err instanceof ApiError ? err.message : 'Unable to place order',
        nextStep: err instanceof ApiError ? err.nextStep : undefined,
      });
    } finally {
      setBusyCart(false);
    }
  };

  const handleCancelPlacedOrder = async (orderId: string) => {
    setBusyCart(true);
    setActionError(null);
    try {
      const res = await api.cancelOrder(orderId);
      setPlacedOrder(res.order);
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Unable to cancel order',
        nextStep: err instanceof ApiError ? err.nextStep : undefined,
      });
    } finally {
      setBusyCart(false);
    }
  };

  const handleRefreshPlacedOrder = async (orderId: string) => {
    try {
      const res = await api.trackOrder(orderId);
      setPlacedOrder(res.order);
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Unable to refresh order',
      });
    }
  };

  const handleBrowseSearch = async (
    e?: React.FormEvent,
    sortOverride?: 'distance' | 'rating',
    includeClosedOverride?: boolean,
  ) => {
    if (e) e.preventDefault();
    const activeSort = sortOverride ?? browseSort;
    const activeIncludeClosed = includeClosedOverride ?? includeClosed;
    setBrowseBusy(true);
    setActionError(null);
    try {
      const res = await api.searchRestaurants({
        query: browseQuery.trim() || undefined,
        excludeAllergens: sessionAllergens,
        limit: 12,
        sort: activeSort,
        includeClosed: activeIncludeClosed,
      });
      setKitchens(res.restaurants);
      setSelectedMenu(null);
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Unable to load open kitchens',
      });
    } finally {
      setBrowseBusy(false);
    }
  };

  const handleOpenKitchenMenu = async (restaurantId: string, restaurantName: string) => {
    setBrowseBusy(true);
    setActionError(null);
    try {
      const res = await api.getMenu(restaurantId);
      setSelectedMenu({
        restaurantId,
        restaurantName: res.restaurant.name || restaurantName,
        dishes: res.dishes,
      });
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Unable to open kitchen menu',
      });
    } finally {
      setBrowseBusy(false);
    }
  };

  const toggleBrowse = () => {
    const next = !browseOpen;
    setBrowseOpen(next);
    if (next && kitchens.length === 0) {
      void handleBrowseSearch();
    }
  };

  const handleCreateGroup = async () => {
    setGroupBusy(true);
    setActionError(null);
    try {
      const res = await api.createGroupOrder(`${user.city} Group Order`);
      setGroupShareCode(res.group.shareCode);
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Could not create group link',
      });
    } finally {
      setGroupBusy(false);
    }
  };

  const handleImportGroup = async () => {
    if (!groupShareCode) return;
    setGroupBusy(true);
    setActionError(null);
    try {
      const res = await api.importGroupOrder(groupShareCode);
      setCart(res.cart);
      invalidatePreview();
      setGroupShareCode(null);
    } catch (err) {
      setActionError({
        message: err instanceof ApiError ? err.message : 'Could not sync group items',
        nextStep: err instanceof ApiError ? err.nextStep : undefined,
      });
    } finally {
      setGroupBusy(false);
    }
  };

  const passRailContent = (
    <div>
      <Ticket
        cart={cart}
        maxPriceRupees={maxPriceRupees}
        busy={busyCart}
        hasActivePreview={Boolean(preview)}
        onSetQuantity={(dishId, qty) => void handleSetQuantity(dishId, qty)}
        onPreview={() => void handlePreview()}
        groupShareCode={groupShareCode}
        groupBusy={groupBusy}
        onCreateGroup={() => void handleCreateGroup()}
        onImportGroup={() => void handleImportGroup()}
        onOpenGroup={groupShareCode ? () => onNavigate(`/group/${groupShareCode}`) : undefined}
      />

      {preview && (
        <ConfirmStub
          preview={preview}
          busy={busyCart}
          onConfirm={handleConfirmOrder}
          onRefreshPreview={() => void handlePreview()}
        />
      )}

      {placedOrder && (
        <Tiffin
          order={placedOrder}
          busy={busyCart}
          onCancel={(id) => void handleCancelPlacedOrder(id)}
          onRefresh={(id) => void handleRefreshPlacedOrder(id)}
        />
      )}
    </div>
  );

  const itemCount = cart.lines.reduce((sum, l) => sum + l.quantity, 0);

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 pb-20 lg:pb-10">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3 border-b border-[var(--steel-line)] pb-3">
        <div>
          <p className="font-mono-pass text-xs text-[var(--ink-muted)]">
            {user.city.toUpperCase()} · {user.diet.toUpperCase()}
            {user.allergens.length > 0 ? ` · NO ${user.allergens.join(', ').toUpperCase()}` : ''}
          </p>
          <h1 className="font-display text-2xl text-[var(--ink)]">Kitchen Counter</h1>
        </div>

        <button
          type="button"
          onClick={toggleBrowse}
          aria-expanded={browseOpen}
          className="min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-4 py-1.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
        >
          <span>Browse open kitchens</span>
          {browseOpen ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>

      <div className="grid gap-8 lg:grid-cols-12 items-start">
        {/* Left: Counter */}
        <section aria-label="Ordering counter" className="lg:col-span-7 min-w-0">
          {browseOpen && (
            <div className="mb-6 border border-[var(--steel-line)] bg-[var(--paper)] p-4">
              <form onSubmit={(e) => void handleBrowseSearch(e)} className="flex gap-2">
                <label htmlFor="browse-kitchen-q" className="sr-only">
                  Search open kitchens or dishes
                </label>
                <input
                  id="browse-kitchen-q"
                  type="text"
                  value={browseQuery}
                  onChange={(e) => setBrowseQuery(e.target.value)}
                  placeholder={`Search dishes or cuisines in ${user.city}`}
                  className="flex-1 min-h-[40px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-1.5 text-sm"
                />
                <button
                  type="submit"
                  disabled={browseBusy}
                  className="min-h-[40px] bg-[var(--ink)] px-4 py-1.5 text-xs font-semibold text-[var(--paper)] cursor-pointer whitespace-nowrap"
                >
                  {browseBusy ? 'Loading…' : 'Search'}
                </button>
              </form>

              {selectedMenu ? (
                <div className="mt-4">
                  <div className="flex items-center justify-between border-b border-[var(--paper-rule)] pb-2">
                    <h2 className="font-display text-base text-[var(--ink)]">
                      {selectedMenu.restaurantName}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setSelectedMenu(null)}
                      className="min-h-[36px] border border-[var(--steel-line)] px-3 py-1 text-xs font-semibold cursor-pointer"
                    >
                      All kitchens
                    </button>
                  </div>
                  <ul className="mt-2 divide-y divide-[var(--paper-rule)] max-h-80 overflow-y-auto">
                    {selectedMenu.dishes.map((dish) => (
                      <li key={dish.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-[var(--ink)] truncate">{dish.name}</p>
                          <p className="font-mono-pass text-[var(--ink-muted)]">
                            {formatRupees(dish.pricePaise)} · {dish.prepMinutes} min ·{' '}
                            {dish.jainFriendly ? 'Jain' : dish.vegType}
                            {dish.allergens.length > 0 ? ` · contains ${dish.allergens.join(', ')}` : ''}
                          </p>
                          {!dish.allowed && dish.blockedReason && (
                            <p className="mt-0.5 font-mono-pass text-[var(--chilli)]">
                              HELD: {dish.blockedReason}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busyCart}
                          onClick={() => void handleAddDish(dish.id, dish.name, 1)}
                          className={`min-h-[36px] px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                            dish.allowed
                              ? 'bg-[var(--ink)] text-[var(--paper)]'
                              : 'border border-[var(--chilli)] text-[var(--chilli)] bg-[var(--paper)]'
                          }`}
                        >
                          {dish.allowed ? 'Add' : 'Try add'}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--paper-rule)] pb-2">
                    <p className="font-mono-pass text-[11px] text-[var(--ink-muted)] truncate">
                      Near {user.addressText} ({user.city})
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setBrowseSort('distance');
                          void handleBrowseSearch(undefined, 'distance');
                        }}
                        className={`min-h-[30px] border px-2.5 py-0.5 font-mono-pass text-[11px] cursor-pointer ${
                          browseSort === 'distance'
                            ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                            : 'border-[var(--steel-line)] text-[var(--ink)]'
                        }`}
                      >
                        Nearest
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBrowseSort('rating');
                          void handleBrowseSearch(undefined, 'rating');
                        }}
                        className={`min-h-[30px] border px-2.5 py-0.5 font-mono-pass text-[11px] cursor-pointer ${
                          browseSort === 'rating'
                            ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                            : 'border-[var(--steel-line)] text-[var(--ink)]'
                        }`}
                      >
                        Top rated
                      </button>
                    </div>
                  </div>
                  <ul className="mt-1 divide-y divide-[var(--paper-rule)]">
                    {kitchens.map((entry) => (
                      <li key={entry.restaurant.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--ink)] truncate">
                            {entry.restaurant.name}{' '}
                            <span className="font-mono-pass font-normal text-[var(--ink-muted)]">
                              ★ {entry.restaurant.rating.toFixed(1)}
                            </span>
                            {!entry.restaurant.openNow && (
                              <span className="ml-2 font-mono-pass text-[11px] font-semibold text-[var(--chilli)]">
                                CLOSED NOW
                              </span>
                            )}
                          </p>
                          <p className="font-mono-pass text-[var(--ink-muted)]">
                            {entry.restaurant.cuisine}
                            {entry.restaurant.distanceKm !== undefined
                              ? ` · ${entry.restaurant.distanceKm} km`
                              : ''}
                            {' · '}
                            {entry.restaurant.etaMinutes} min · {entry.restaurant.openHours} ·{' '}
                            {entry.dishes.length} safe match{entry.dishes.length === 1 ? '' : 'es'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleOpenKitchenMenu(entry.restaurant.id, entry.restaurant.name)}
                          className="min-h-[36px] border border-[var(--ink)] px-3 py-1 font-semibold text-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Menu
                        </button>
                      </li>
                    ))}
                    {!browseBusy && kitchens.length === 0 && (
                      <li className="py-3 text-xs text-[var(--ink-muted)] space-y-2">
                        <p>
                          No kitchens in {user.city} are open right now (most close after 23:00 IST; Mumbai, Hyderabad, and Chennai also have late-night 18:00–02:00 kitchens).
                        </p>
                        {!includeClosed && (
                          <button
                            type="button"
                            onClick={() => {
                              setIncludeClosed(true);
                              void handleBrowseSearch(undefined, undefined, true);
                            }}
                            className="min-h-[34px] border border-[var(--ink)] px-3 py-1 font-semibold text-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer"
                          >
                            Show closed kitchens anyway
                          </button>
                        )}
                      </li>
                    )}
                  </ul>
                </div>
              )}
            </div>
          )}

          <Rail chits={chits} pendingLabel={pendingChitLabel} />

          {messages.length === 0 && !streamingText ? (
            <div className="border border-[var(--steel-line)] bg-[var(--paper)] p-5">
              <p className="font-mono-pass text-xs text-[var(--ink-muted)]">
                READY AT THE PASS
                {suggestions
                  ? ` · ${suggestions.mealSlot.toUpperCase()} (${suggestions.istTimeLabel}) · ${suggestions.weather.summary.toUpperCase()}`
                  : ''}
              </p>
              <p className="mt-1 text-base font-semibold text-[var(--ink)]">
                {suggestions?.favorites?.[0]
                  ? `Welcome back — want your usual from ${suggestions.favorites[0].restaurantName}, or something new?`
                  : 'Ask for what you feel like eating (English or Hinglish), or pick an example below.'}
              </p>
              {suggestions?.favorites?.[0] && (
                <div className="mt-3 border border-[var(--leaf)] bg-[var(--steel)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono-pass text-[var(--ink)]">
                    USUAL: {suggestions.favorites[0].restaurantName} (
                    {suggestions.favorites[0].topDishes
                      .filter((d) => d.allowed)
                      .map((d) => d.dishName)
                      .slice(0, 2)
                      .join(', ') || 'menu items'}
                    )
                  </span>
                  <button
                    type="button"
                    disabled={busyChat}
                    onClick={() =>
                      void handleSend(`Order my usual from ${suggestions.favorites[0].restaurantName}`)
                    }
                    className="min-h-[34px] bg-[var(--ink)] px-3 py-1 font-semibold text-[var(--paper)] cursor-pointer"
                  >
                    Order my usual
                  </button>
                </div>
              )}
              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {(suggestions?.prompts?.length ? suggestions.prompts : EMPTY_PROMPTS).map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={busyChat}
                    onClick={() => void handleSend(prompt)}
                    className="min-h-[44px] border border-[var(--steel-line)] bg-[var(--paper)] px-3 py-2 text-left text-xs font-semibold text-[var(--ink)] hover:border-[var(--ink)] hover:bg-[var(--steel)] cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((msg, idx) =>
                msg.role === 'user' ? (
                  <div key={msg.id} className="text-right">
                    <p
                      className={`inline-block max-w-xl text-base font-semibold ${
                        msg.failed ? 'text-[var(--chilli)]' : 'text-[var(--ink)]'
                      }`}
                    >
                      {msg.text}
                    </p>
                    {msg.failed && (
                      <div className="mt-1 flex justify-end gap-2 text-[11px] font-mono-pass">
                        <span className="text-[var(--chilli)]">Not delivered</span>
                        <button
                          type="button"
                          disabled={busyChat}
                          onClick={() => {
                            setMessages((prev) => prev.filter((m) => m.id !== msg.id));
                            void handleSend(msg.text);
                          }}
                          className="underline text-[var(--ink)] cursor-pointer"
                        >
                          Retry
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    key={msg.id}
                    className={idx < messages.length - 1 ? 'border-b border-[var(--steel-line)] pb-4' : 'pb-2'}
                  >
                    <p className="whitespace-pre-line text-sm text-[var(--ink)]">{msg.text}</p>

                    {msg.blockedHolds?.map((hold, idx) => (
                      <HoldStamp key={`${msg.id}-h-${idx}`} hold={hold} />
                    ))}

                    {msg.options && msg.options.length > 0 && (
                      <div className="mt-2">
                        {msg.options.map((opt) => (
                          <OptionRow
                            key={`${msg.id}-opt-${opt.dishId}-${opt.index}`}
                            option={opt}
                            disabled={busyCart}
                            onAdd={(o) => void handleAddDish(o.dishId, o.dishName, 1)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ),
              )}

              {streamingText && (
                <div className="pb-2">
                  <p className="whitespace-pre-line text-sm text-[var(--ink)]">{streamingText}</p>
                </div>
              )}
            </div>
          )}

          {holdNotice && <HoldStamp hold={holdNotice} />}

          {conflictPrompt && (
            <div
              role="status"
              className="my-3 border-2 border-[var(--haldi)] bg-[var(--paper)] p-4 text-xs"
            >
              <p className="font-semibold text-[var(--ink)]">
                Your ticket already has items from {cart.restaurantName ?? 'another kitchen'}. Replace it with{' '}
                {conflictPrompt.dishName}?
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyCart}
                  onClick={() =>
                    void handleAddDish(
                      conflictPrompt.dishId,
                      conflictPrompt.dishName,
                      conflictPrompt.quantity,
                      true,
                    )
                  }
                  className="min-h-[40px] bg-[var(--ink)] px-4 py-1.5 font-semibold text-[var(--paper)] cursor-pointer"
                >
                  Replace ticket and add
                </button>
                <button
                  type="button"
                  onClick={() => setConflictPrompt(null)}
                  className="min-h-[40px] border border-[var(--ink)] bg-[var(--paper)] px-4 py-1.5 font-semibold text-[var(--ink)] cursor-pointer"
                >
                  Keep current ticket
                </button>
              </div>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="my-3 border border-[var(--chilli)] bg-[var(--paper)] p-3 text-xs text-[var(--chilli)]"
            >
              <p className="font-semibold">{actionError.message}</p>
              {actionError.nextStep && (
                <p className="mt-0.5 text-[var(--ink-muted)]">{actionError.nextStep}</p>
              )}
            </div>
          )}

          <Composer
            onSend={(text) => void handleSend(text)}
            disabled={busyChat}
            voiceOut={voiceOut}
            onToggleVoiceOut={() => {
              setVoiceOut((prev) => {
                if (prev && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                  window.speechSynthesis.cancel();
                }
                return !prev;
              });
            }}
          />
          <div ref={counterEndRef} />
        </section>

        {/* Right: Desktop Hanging Ticket Rail */}
        <aside className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20">
          {passRailContent}
        </aside>
      </div>

      {/* Mobile compact sticky ticket toggle (< 15% of 844px mobile viewport combined with NavBar) */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-20 border-t border-[var(--ink)] bg-[var(--paper)] px-4 py-2">
        <div className="flex items-center justify-between gap-3">
          <div className="font-mono-pass text-xs">
            <span className="font-semibold text-[var(--ink)]">
              {placedOrder
                ? `${placedOrder.orderId} · ${placedOrder.status}`
                : `${itemCount} item${itemCount === 1 ? '' : 's'} · ${formatRupees(cart.totalPaise)}`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileSheetOpen((v) => !v)}
            aria-expanded={mobileSheetOpen}
            className="min-h-[36px] bg-[var(--ink)] px-3.5 py-1.5 text-xs font-semibold text-[var(--paper)] flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ReceiptText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{mobileSheetOpen ? 'Hide ticket' : 'View ticket'}</span>
          </button>
        </div>
      </div>

      {mobileSheetOpen && (
        <div
          role="dialog"
          aria-label="Order ticket drawer"
          className="lg:hidden fixed inset-x-0 bottom-[53px] top-16 z-20 overflow-y-auto bg-[var(--steel)] p-4 border-t border-[var(--ink)]"
        >
          <div className="mb-2 flex justify-end">
            <button
              type="button"
              onClick={() => setMobileSheetOpen(false)}
              aria-label="Close ticket drawer"
              className="min-h-[40px] min-w-[40px] border border-[var(--ink)] bg-[var(--paper)] flex items-center justify-center cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {passRailContent}
        </div>
      )}
    </main>
  );
}
