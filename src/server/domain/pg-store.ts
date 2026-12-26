import type postgres from 'postgres';
import type { Diet, GroupOrderStatus, OrderStatus, VegType } from '../db/schema.ts';
import type { DomainStore, DomainTx, StoredCart, StoredConfirmation } from './store.ts';
import type {
  DishRecord,
  OrderPreview,
  OrderRecord,
  OrderTimelineEvent,
  RestaurantRecord,
  StoredGroupOrder,
  StoredGroupOrderItem,
  UserProfile,
} from './types.ts';

function parseJsonArray<T>(val: unknown): T[] {
  if (Array.isArray(val)) return val as T[];
  if (typeof val === 'string') return JSON.parse(val) as T[];
  return [];
}

function parseJsonObject<T>(val: unknown): T {
  if (typeof val === 'string') return JSON.parse(val) as T;
  return val as T;
}

function mapRestaurant(row: Record<string, unknown>): RestaurantRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    city: String(row.city),
    cuisine: String(row.cuisine),
    description: String(row.description),
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    openHours: String(row.open_hours),
    isOpen: Boolean(row.is_open),
    priceBand: Number(row.price_band),
  };
}

function mapDish(row: Record<string, unknown>): DishRecord {
  return {
    id: String(row.id),
    restaurantId: String(row.restaurant_id),
    name: String(row.name),
    vegType: String(row.veg_type) as VegType,
    jainFriendly: Boolean(row.jain_friendly),
    spiceLevel: Number(row.spice_level),
    allergens: parseJsonArray<string>(row.allergens),
    pricePaise: Number(row.price_paise),
    prepMinutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

export class PostgresDomainStore implements DomainStore {
  private readonly sql: postgres.Sql;

  constructor(sql: postgres.Sql) {
    this.sql = sql;
  }

  async withTransaction<T>(fn: (tx: DomainTx) => Promise<T>): Promise<T> {
    return await this.sql.begin(async (rawTx) => {
      const q = rawTx as unknown as postgres.Sql;
      const tx: DomainTx = {
        getUser: async (userId) => {
          const rows = await q`SELECT * FROM users WHERE id = ${userId} LIMIT 1`;
          if (rows.length === 0) return null;
          const u = rows[0];
          return {
            id: String(u.id),
            email: String(u.email),
            name: String(u.name),
            phone: String(u.phone),
            addressText: String(u.address_text),
            city: String(u.city),
            lat: Number(u.lat),
            lng: Number(u.lng),
            diet: String(u.diet) as Diet,
            allergens: parseJsonArray<string>(u.allergens),
            budgetPaise: u.budget_paise === null ? null : Number(u.budget_paise),
          } satisfies UserProfile;
        },

        getRestaurant: async (restaurantId) => {
          const rows = await q`SELECT * FROM restaurants WHERE id = ${restaurantId} LIMIT 1`;
          return rows.length ? mapRestaurant(rows[0]) : null;
        },

        listRestaurantsByCity: async (city) => {
          const rows = await q`SELECT * FROM restaurants WHERE LOWER(city) = LOWER(${city}) ORDER BY id`;
          return rows.map(mapRestaurant);
        },

        getDish: async (dishId) => {
          const rows = await q`SELECT * FROM dishes WHERE id = ${dishId} LIMIT 1`;
          return rows.length ? mapDish(rows[0]) : null;
        },

        listDishesByRestaurant: async (restaurantId) => {
          const rows = await q`SELECT * FROM dishes WHERE restaurant_id = ${restaurantId} ORDER BY id`;
          return rows.map(mapDish);
        },

        listDishesByIds: async (dishIds) => {
          if (dishIds.length === 0) return [];
          const rows = await q`SELECT * FROM dishes WHERE id = ANY(${dishIds})`;
          return rows.map(mapDish);
        },

        searchCityDishes: async (city, query) => {
          const trimmed = query?.trim();
          const tokens = trimmed
            ? trimmed
                .toLowerCase()
                .split(/\s+/)
                .filter((t) => t.length >= 2)
            : [];
          const rows = trimmed
            ? await q`
                SELECT
                  r.id AS r_id, r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine,
                  r.description AS r_description, r.lat AS r_lat, r.lng AS r_lng,
                  r.rating AS r_rating, r.open_hours AS r_open_hours, r.is_open AS r_is_open,
                  r.price_band AS r_price_band,
                  d.id AS d_id, d.restaurant_id AS d_restaurant_id, d.name AS d_name,
                  d.veg_type AS d_veg_type, d.jain_friendly AS d_jain_friendly,
                  d.spice_level AS d_spice_level, d.allergens AS d_allergens,
                  d.price_paise AS d_price_paise, d.prep_minutes AS d_prep_minutes, d.rating AS d_rating
                FROM dishes d
                JOIN restaurants r ON r.id = d.restaurant_id
                WHERE LOWER(r.city) = LOWER(${city})
                  AND (
                    d.name ILIKE ${'%' + trimmed + '%'}
                    OR r.name ILIKE ${'%' + trimmed + '%'}
                    OR r.cuisine ILIKE ${'%' + trimmed + '%'}
                    OR similarity(d.name, ${trimmed}) > 0.25
                    OR similarity(r.name, ${trimmed}) > 0.25
                    OR (
                      ${tokens.length > 1}
                      AND NOT EXISTS (
                        SELECT 1 FROM unnest(${tokens}::text[]) AS tok(w)
                        WHERE NOT (
                          d.name ILIKE '%' || tok.w || '%'
                          OR r.name ILIKE '%' || tok.w || '%'
                          OR r.cuisine ILIKE '%' || tok.w || '%'
                        )
                      )
                    )
                  )
                ORDER BY GREATEST(similarity(d.name, ${trimmed}), similarity(r.name, ${trimmed})) DESC, d.rating DESC
              `
            : await q`
                SELECT
                  r.id AS r_id, r.name AS r_name, r.city AS r_city, r.cuisine AS r_cuisine,
                  r.description AS r_description, r.lat AS r_lat, r.lng AS r_lng,
                  r.rating AS r_rating, r.open_hours AS r_open_hours, r.is_open AS r_is_open,
                  r.price_band AS r_price_band,
                  d.id AS d_id, d.restaurant_id AS d_restaurant_id, d.name AS d_name,
                  d.veg_type AS d_veg_type, d.jain_friendly AS d_jain_friendly,
                  d.spice_level AS d_spice_level, d.allergens AS d_allergens,
                  d.price_paise AS d_price_paise, d.prep_minutes AS d_prep_minutes, d.rating AS d_rating
                FROM dishes d
                JOIN restaurants r ON r.id = d.restaurant_id
                WHERE LOWER(r.city) = LOWER(${city})
                ORDER BY r.rating DESC, d.rating DESC
              `;

          return rows.map((row) => ({
            restaurant: mapRestaurant({
              id: row.r_id,
              name: row.r_name,
              city: row.r_city,
              cuisine: row.r_cuisine,
              description: row.r_description,
              lat: row.r_lat,
              lng: row.r_lng,
              rating: row.r_rating,
              open_hours: row.r_open_hours,
              is_open: row.r_is_open,
              price_band: row.r_price_band,
            }),
            dish: mapDish({
              id: row.d_id,
              restaurant_id: row.d_restaurant_id,
              name: row.d_name,
              veg_type: row.d_veg_type,
              jain_friendly: row.d_jain_friendly,
              spice_level: row.d_spice_level,
              allergens: row.d_allergens,
              price_paise: row.d_price_paise,
              prep_minutes: row.d_prep_minutes,
              rating: row.d_rating,
            }),
          }));
        },

        getCart: async (userId, lock = false) => {
          if (lock) {
            await q`
              INSERT INTO carts (user_id, restaurant_id, session_allergens)
              VALUES (${userId}, NULL, '[]'::jsonb)
              ON CONFLICT (user_id) DO NOTHING
            `;
          }
          const cartRows = lock
            ? await q`SELECT * FROM carts WHERE user_id = ${userId} FOR UPDATE`
            : await q`SELECT * FROM carts WHERE user_id = ${userId} LIMIT 1`;
          const itemRows = await q`SELECT * FROM cart_items WHERE user_id = ${userId} ORDER BY id`;
          if (cartRows.length === 0) {
            return { userId, restaurantId: null, sessionAllergens: [], items: [] } satisfies StoredCart;
          }
          return {
            userId,
            restaurantId: cartRows[0].restaurant_id ? String(cartRows[0].restaurant_id) : null,
            sessionAllergens: parseJsonArray<string>(cartRows[0].session_allergens),
            items: itemRows.map((i) => ({
              dishId: String(i.dish_id),
              quantity: Number(i.quantity),
              unitPricePaise: Number(i.unit_price_paise),
            })),
          };
        },

        saveCart: async (cart) => {
          await q`
            INSERT INTO carts (user_id, restaurant_id, session_allergens, updated_at)
            VALUES (${cart.userId}, ${cart.restaurantId}, ${JSON.stringify(cart.sessionAllergens)}::jsonb, NOW())
            ON CONFLICT (user_id) DO UPDATE SET
              restaurant_id = EXCLUDED.restaurant_id,
              session_allergens = EXCLUDED.session_allergens,
              updated_at = NOW()
          `;
          await q`DELETE FROM cart_items WHERE user_id = ${cart.userId}`;
          for (const item of cart.items) {
            await q`
              INSERT INTO cart_items (user_id, dish_id, quantity, unit_price_paise)
              VALUES (${cart.userId}, ${item.dishId}, ${item.quantity}, ${item.unitPricePaise})
            `;
          }
        },

        clearCart: async (userId) => {
          await q`DELETE FROM cart_items WHERE user_id = ${userId}`;
          await q`UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = ${userId}`;
        },

        createConfirmation: async (conf) => {
          await q`
            INSERT INTO confirmations (
              id, user_id, restaurant_id, cart_hash, lines_snapshot, total_paise,
              eta_minutes, address_text, constraints_snapshot, requires_amount_confirmation, expires_at
            ) VALUES (
              ${conf.id}, ${conf.userId}, ${conf.restaurantId}, ${conf.cartHash},
              ${JSON.stringify(conf.linesSnapshot)}::jsonb, ${conf.totalPaise},
              ${conf.etaMinutes}, ${conf.addressText}, ${JSON.stringify(conf.constraintsSnapshot)}::jsonb,
              ${conf.requiresAmountConfirmation}, ${conf.expiresAt}
            )
          `;
        },

        getConfirmationForUpdate: async (confirmationId) => {
          const rows = await q`SELECT * FROM confirmations WHERE id = ${confirmationId} FOR UPDATE`;
          if (rows.length === 0) return null;
          const c = rows[0];
          return {
            id: String(c.id),
            userId: String(c.user_id),
            restaurantId: String(c.restaurant_id),
            cartHash: String(c.cart_hash),
            linesSnapshot: parseJsonArray<OrderPreview['lines'][number]>(c.lines_snapshot),
            totalPaise: Number(c.total_paise),
            etaMinutes: Number(c.eta_minutes),
            addressText: String(c.address_text),
            constraintsSnapshot: parseJsonObject<{ diet: Diet; allergens: string[] }>(c.constraints_snapshot),
            requiresAmountConfirmation: Boolean(c.requires_amount_confirmation),
            expiresAt: new Date(String(c.expires_at)),
            usedAt: c.used_at ? new Date(String(c.used_at)) : null,
            orderId: c.order_id ? String(c.order_id) : null,
          } satisfies StoredConfirmation;
        },

        getLatestValidConfirmation: async (userId, now) => {
          const rows = await q`
            SELECT * FROM confirmations
            WHERE user_id = ${userId} AND used_at IS NULL AND expires_at > ${now}
            ORDER BY created_at DESC, expires_at DESC
            LIMIT 1
          `;
          if (rows.length === 0) return null;
          const c = rows[0];
          return {
            id: String(c.id),
            userId: String(c.user_id),
            restaurantId: String(c.restaurant_id),
            cartHash: String(c.cart_hash),
            linesSnapshot: parseJsonArray<OrderPreview['lines'][number]>(c.lines_snapshot),
            totalPaise: Number(c.total_paise),
            etaMinutes: Number(c.eta_minutes),
            addressText: String(c.address_text),
            constraintsSnapshot: parseJsonObject<{ diet: Diet; allergens: string[] }>(c.constraints_snapshot),
            requiresAmountConfirmation: Boolean(c.requires_amount_confirmation),
            expiresAt: new Date(String(c.expires_at)),
            usedAt: c.used_at ? new Date(String(c.used_at)) : null,
            orderId: c.order_id ? String(c.order_id) : null,
          } satisfies StoredConfirmation;
        },

        markConfirmationUsed: async (confirmationId, usedAt, orderId) => {
          await q`
            UPDATE confirmations
            SET used_at = ${usedAt}, order_id = ${orderId}
            WHERE id = ${confirmationId}
          `;
        },

        invalidateUnusedConfirmations: async (userId, now) => {
          await q`
            UPDATE confirmations
            SET expires_at = ${new Date(now.getTime() - 1000)}
            WHERE user_id = ${userId} AND used_at IS NULL AND expires_at > ${now}
          `;
        },

        createOrder: async (order, initialEvents) => {
          await q`
            INSERT INTO orders (
              id, user_id, restaurant_id, confirmation_id, lines_snapshot, total_paise,
              prep_minutes, travel_minutes, eta_minutes, address_text, status, placed_at, cancelled_at
            ) VALUES (
              ${order.id}, ${order.userId}, ${order.restaurantId}, ${order.confirmationId},
              ${JSON.stringify(order.linesSnapshot)}::jsonb, ${order.totalPaise},
              ${order.prepMinutes}, ${order.travelMinutes}, ${order.etaMinutes},
              ${order.addressText}, ${order.status}, ${order.placedAt}, ${order.cancelledAt}
            )
          `;
          for (const ev of initialEvents) {
            await q`
              INSERT INTO order_events (order_id, status, occurred_at)
              VALUES (${order.id}, ${ev.status}, ${new Date(ev.occurredAt)})
              ON CONFLICT (order_id, status) DO NOTHING
            `;
          }
        },

        getOrder: async (orderId) => {
          const rows = await q`SELECT * FROM orders WHERE id = ${orderId} LIMIT 1`;
          if (rows.length === 0) return null;
          const o = rows[0];
          return {
            id: String(o.id),
            userId: String(o.user_id),
            restaurantId: String(o.restaurant_id),
            confirmationId: String(o.confirmation_id),
            linesSnapshot: parseJsonArray<OrderPreview['lines'][number]>(o.lines_snapshot),
            totalPaise: Number(o.total_paise),
            prepMinutes: Number(o.prep_minutes),
            travelMinutes: Number(o.travel_minutes),
            etaMinutes: Number(o.eta_minutes),
            addressText: String(o.address_text),
            status: String(o.status) as OrderStatus,
            placedAt: new Date(String(o.placed_at)),
            cancelledAt: o.cancelled_at ? new Date(String(o.cancelled_at)) : null,
          } satisfies OrderRecord;
        },

        getOrderEvents: async (orderId) => {
          const rows = await q`
            SELECT status, occurred_at FROM order_events
            WHERE order_id = ${orderId}
            ORDER BY occurred_at ASC
          `;
          return rows.map((r) => ({
            status: String(r.status) as OrderStatus,
            occurredAt: new Date(String(r.occurred_at)).toISOString(),
          }));
        },

        listUserOrders: async (userId, limit = 20) => {
          const rows = await q`
            SELECT * FROM orders
            WHERE user_id = ${userId}
            ORDER BY placed_at DESC
            LIMIT ${limit}
          `;
          return rows.map((o) => ({
            id: String(o.id),
            userId: String(o.user_id),
            restaurantId: String(o.restaurant_id),
            confirmationId: String(o.confirmation_id),
            linesSnapshot: parseJsonArray<OrderPreview['lines'][number]>(o.lines_snapshot),
            totalPaise: Number(o.total_paise),
            prepMinutes: Number(o.prep_minutes),
            travelMinutes: Number(o.travel_minutes),
            etaMinutes: Number(o.eta_minutes),
            addressText: String(o.address_text),
            status: String(o.status) as OrderStatus,
            placedAt: new Date(String(o.placed_at)),
            cancelledAt: o.cancelled_at ? new Date(String(o.cancelled_at)) : null,
          }));
        },

        saveOrderProgress: async (orderId, status, events, cancelledAt) => {
          if (cancelledAt !== undefined) {
            await q`
              UPDATE orders SET status = ${status}, cancelled_at = ${cancelledAt}
              WHERE id = ${orderId}
            `;
          } else {
            await q`UPDATE orders SET status = ${status} WHERE id = ${orderId}`;
          }
          for (const ev of events) {
            await q`
              INSERT INTO order_events (order_id, status, occurred_at)
              VALUES (${orderId}, ${ev.status}, ${new Date(ev.occurredAt)})
              ON CONFLICT (order_id, status) DO NOTHING
            `;
          }
        },

        createGroupOrder: async (group, initialItems = []) => {
          await q`
            INSERT INTO group_orders (
              id, share_code, host_user_id, title, city, restaurant_id,
              diet, allergens, status, expires_at, created_at
            ) VALUES (
              ${group.id}, ${group.shareCode}, ${group.hostUserId}, ${group.title},
              ${group.city}, ${group.restaurantId}, ${group.diet},
              ${JSON.stringify(group.allergens)}::jsonb, ${group.status},
              ${group.expiresAt}, ${group.createdAt}
            )
          `;
          for (const item of initialItems) {
            await q`
              INSERT INTO group_order_items (group_order_id, guest_name, guest_key, dish_id, quantity, unit_price_paise)
              VALUES (${group.id}, ${item.guestName}, ${item.guestKey ?? ''}, ${item.dishId}, ${item.quantity}, ${item.unitPricePaise})
              ON CONFLICT (group_order_id, guest_name, dish_id) DO UPDATE SET
                quantity = EXCLUDED.quantity,
                unit_price_paise = EXCLUDED.unit_price_paise,
                guest_key = COALESCE(NULLIF(EXCLUDED.guest_key, ''), group_order_items.guest_key)
            `;
          }
        },

        getGroupOrder: async (shareCode, lock = false) => {
          const rows = lock
            ? await q`SELECT * FROM group_orders WHERE share_code = ${shareCode} FOR UPDATE`
            : await q`SELECT * FROM group_orders WHERE share_code = ${shareCode} LIMIT 1`;
          if (rows.length === 0) return null;
          const g = rows[0];
          const group: StoredGroupOrder = {
            id: String(g.id),
            shareCode: String(g.share_code),
            hostUserId: String(g.host_user_id),
            title: String(g.title),
            city: String(g.city),
            restaurantId: g.restaurant_id ? String(g.restaurant_id) : null,
            diet: String(g.diet) as Diet,
            allergens: parseJsonArray<string>(g.allergens),
            status: String(g.status) as GroupOrderStatus,
            expiresAt: new Date(String(g.expires_at)),
            createdAt: new Date(String(g.created_at)),
          };
          const itemRows = await q`
            SELECT * FROM group_order_items
            WHERE group_order_id = ${group.id}
            ORDER BY id ASC
          `;
          const items: StoredGroupOrderItem[] = itemRows.map((i) => ({
            id: Number(i.id),
            groupOrderId: String(i.group_order_id),
            guestName: String(i.guest_name),
            guestKey: i.guest_key ? String(i.guest_key) : undefined,
            dishId: String(i.dish_id),
            quantity: Number(i.quantity),
            unitPricePaise: Number(i.unit_price_paise),
          }));
          return { group, items };
        },

        upsertGroupOrderItem: async (groupOrderId, item, restaurantIdToSet) => {
          if (restaurantIdToSet) {
            await q`
              UPDATE group_orders
              SET restaurant_id = ${restaurantIdToSet}
              WHERE id = ${groupOrderId} AND restaurant_id IS NULL
            `;
          }
          await q`
            INSERT INTO group_order_items (group_order_id, guest_name, guest_key, dish_id, quantity, unit_price_paise)
            VALUES (${groupOrderId}, ${item.guestName}, ${item.guestKey ?? ''}, ${item.dishId}, ${item.quantity}, ${item.unitPricePaise})
            ON CONFLICT (group_order_id, guest_name, dish_id) DO UPDATE SET
              quantity = EXCLUDED.quantity,
              unit_price_paise = EXCLUDED.unit_price_paise,
              guest_key = COALESCE(NULLIF(EXCLUDED.guest_key, ''), group_order_items.guest_key)
          `;
        },

        removeGroupOrderItem: async (groupOrderId, guestName, dishId) => {
          await q`
            DELETE FROM group_order_items
            WHERE group_order_id = ${groupOrderId}
              AND LOWER(guest_name) = LOWER(${guestName})
              AND dish_id = ${dishId}
          `;
        },

        updateGroupOrderStatus: async (groupOrderId, status) => {
          await q`
            UPDATE group_orders
            SET status = ${status}
            WHERE id = ${groupOrderId}
          `;
        },
      };

      return await fn(tx);
    });
  }
}
