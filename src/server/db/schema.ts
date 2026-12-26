import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ['veg', 'egg', 'nonveg'] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ORDER_STATUSES = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull().default(''),
  addressText: text('address_text').notNull(),
  city: text('city').notNull(),
  lat: real('lat').notNull(),
  lng: real('lng').notNull(),
  diet: text('diet').$type<Diet>().notNull().default('veg'),
  allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
  budgetPaise: integer('budget_paise'),
  isEval: boolean('is_eval').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const mcpTokens = pgTable(
  'mcp_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('default'),
    tokenPrefix: text('token_prefix').notNull().default(''),
    tokenHash: text('token_hash').notNull().unique(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('mcp_tokens_user_idx').on(t.userId)],
);

export const authSessions = pgTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_sessions_user_idx').on(t.userId)],
);

export const restaurants = pgTable(
  'restaurants',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    cuisine: text('cuisine').notNull(),
    description: text('description').notNull(),
    lat: real('lat').notNull(),
    lng: real('lng').notNull(),
    rating: real('rating').notNull(),
    openHours: text('open_hours').notNull(),
    isOpen: boolean('is_open').notNull(),
    priceBand: integer('price_band').notNull(),
  },
  (t) => [index('restaurants_city_idx').on(t.city)],
);

export const dishes = pgTable(
  'dishes',
  {
    id: text('id').primaryKey(),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    vegType: text('veg_type').$type<VegType>().notNull(),
    jainFriendly: boolean('jain_friendly').notNull(),
    spiceLevel: integer('spice_level').notNull(),
    allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
    pricePaise: integer('price_paise').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    rating: real('rating').notNull(),
  },
  (t) => [index('dishes_restaurant_idx').on(t.restaurantId)],
);

export const carts = pgTable('carts', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  restaurantId: text('restaurant_id').references(() => restaurants.id, {
    onDelete: 'set null',
  }),
  sessionAllergens: jsonb('session_allergens').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable(
  'cart_items',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => carts.userId, { onDelete: 'cascade' }),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
  },
  (t) => [uniqueIndex('cart_items_user_dish_uniq').on(t.userId, t.dishId)],
);

export const confirmations = pgTable(
  'confirmations',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    cartHash: text('cart_hash').notNull(),
    linesSnapshot: jsonb('lines_snapshot')
      .$type<
        Array<{
          dishId: string;
          name: string;
          quantity: number;
          unitPricePaise: number;
          lineTotalPaise: number;
        }>
      >()
      .notNull(),
    totalPaise: integer('total_paise').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    addressText: text('address_text').notNull(),
    constraintsSnapshot: jsonb('constraints_snapshot')
      .$type<{ diet: Diet; allergens: string[] }>()
      .notNull(),
    requiresAmountConfirmation: boolean('requires_amount_confirmation').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    orderId: text('order_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('confirmations_user_idx').on(t.userId)],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    restaurantId: text('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    confirmationId: text('confirmation_id')
      .notNull()
      .unique()
      .references(() => confirmations.id),
    linesSnapshot: jsonb('lines_snapshot')
      .$type<
        Array<{
          dishId: string;
          name: string;
          quantity: number;
          unitPricePaise: number;
          lineTotalPaise: number;
        }>
      >()
      .notNull(),
    totalPaise: integer('total_paise').notNull(),
    prepMinutes: integer('prep_minutes').notNull(),
    travelMinutes: integer('travel_minutes').notNull(),
    etaMinutes: integer('eta_minutes').notNull(),
    addressText: text('address_text').notNull(),
    status: text('status').$type<OrderStatus>().notNull().default('PLACED'),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [index('orders_user_idx').on(t.userId)],
);

export const orderEvents = pgTable(
  'order_events',
  {
    id: serial('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    status: text('status').$type<OrderStatus>().notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('order_events_order_status_uniq').on(t.orderId, t.status)],
);

export const GROUP_ORDER_STATUSES = ['OPEN', 'IMPORTED', 'CLOSED'] as const;
export type GroupOrderStatus = (typeof GROUP_ORDER_STATUSES)[number];

export const groupOrders = pgTable(
  'group_orders',
  {
    id: text('id').primaryKey(),
    shareCode: text('share_code').notNull().unique(),
    hostUserId: text('host_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default('Table Group Order'),
    city: text('city').notNull(),
    restaurantId: text('restaurant_id').references(() => restaurants.id, { onDelete: 'set null' }),
    diet: text('diet').$type<Diet>().notNull(),
    allergens: jsonb('allergens').$type<string[]>().notNull().default([]),
    status: text('status').$type<GroupOrderStatus>().notNull().default('OPEN'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('group_orders_host_idx').on(t.hostUserId)],
);

export const groupOrderItems = pgTable(
  'group_order_items',
  {
    id: serial('id').primaryKey(),
    groupOrderId: text('group_order_id')
      .notNull()
      .references(() => groupOrders.id, { onDelete: 'cascade' }),
    guestName: text('guest_name').notNull(),
    guestKey: text('guest_key').notNull().default(''),
    dishId: text('dish_id')
      .notNull()
      .references(() => dishes.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull(),
    unitPricePaise: integer('unit_price_paise').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('group_order_items_guest_dish_uniq').on(t.groupOrderId, t.guestName, t.dishId)],
);
