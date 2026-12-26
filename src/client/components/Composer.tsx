import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';

interface ComposerProps {
  onSend: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
  voiceOut?: boolean;
  onToggleVoiceOut?: () => void;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export function Composer({
  onSend,
  disabled,
  placeholder = 'Type or press mic — e.g. something spicy under ₹300, no peanuts',
  voiceOut = false,
  onToggleVoiceOut,
}: ComposerProps) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
      speechSynthesis?: SpeechSynthesis;
    };
    setMounted(true);
    setSpeechSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setTtsSupported(Boolean(win.speechSynthesis));
    return () => {
      recRef.current?.stop();
    };
  }, []);

  const toggleVoice = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || disabled) return;
    setText('');
    onSend(clean);
  };

  return (
    <form onSubmit={submit} className="mt-4 border-t border-[var(--steel-line)] pt-4">
      <label htmlFor="genie-composer-input" className="sr-only">
        Ask Genie to find or update your order
      </label>
      <div className="flex items-stretch gap-2">
        <input
          id="genie-composer-input"
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={disabled}
          placeholder={placeholder}
          className="flex-1 min-w-0 min-h-[44px] border border-[var(--ink)] bg-[var(--paper)] px-3.5 py-2 text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)]"
        />

        {ttsSupported && onToggleVoiceOut && (
          <button
            type="button"
            onClick={onToggleVoiceOut}
            aria-label={voiceOut ? 'Mute spoken replies' : 'Speak Genie replies aloud'}
            aria-pressed={voiceOut}
            title={voiceOut ? 'Voice output ON' : 'Voice output OFF'}
            className={`min-h-[44px] min-w-[44px] px-3 border flex items-center justify-center cursor-pointer ${
              voiceOut
                ? 'border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]'
                : 'border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--steel)]'
            }`}
          >
            {voiceOut ? (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <VolumeX className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}

        {speechSupported ? (
          <button
            type="button"
            onClick={toggleVoice}
            disabled={disabled}
            aria-label={listening ? 'Stop voice input' : 'Start voice input'}
            aria-pressed={listening}
            className={`min-h-[44px] min-w-[44px] px-3 border flex items-center justify-center cursor-pointer ${
              listening
                ? 'border-[var(--chilli)] bg-[var(--chilli)] text-[var(--paper)]'
                : 'border-[var(--ink)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--steel)]'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          </button>
        ) : (
          mounted && (
            <button
              type="button"
              disabled
              aria-label="Voice dictation unavailable in this browser"
              title="Voice dictation requires Chrome, Edge, or Safari — type English or Hinglish anytime"
              className="min-h-[44px] min-w-[44px] px-3 border border-[var(--steel-line)] bg-[var(--paper)] text-[var(--ink-muted)] opacity-50 flex items-center justify-center cursor-not-allowed"
            >
              <MicOff className="h-4 w-4" aria-hidden="true" />
            </button>
          )
        )}

        <button
          type="submit"
          disabled={disabled || !text.trim()}
          className="min-h-[44px] px-5 py-2 bg-[var(--ink)] text-sm font-semibold text-[var(--paper)] hover:opacity-90 disabled:opacity-45 cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <span>Send</span>
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {listening ? (
        <p className="mt-1.5 font-mono-pass text-xs text-[var(--chilli)]">
          Listening via browser speech recognition (English / Hinglish)…
        </p>
      ) : (
        mounted &&
        !speechSupported && (
          <p className="mt-1.5 font-mono-pass text-[11px] text-[var(--ink-muted)]">
            Voice dictation unavailable in this browser — type English or Hinglish anytime.
          </p>
        )
      )}
    </form>
  );
}
