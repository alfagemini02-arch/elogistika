export type TelegramContactMessage = {
  from?: { id?: unknown };
  chat?: { id?: unknown; type?: unknown };
  contact?: { user_id?: unknown; phone_number?: unknown };
  reply_to_message?: { message_id?: unknown };
  forward_origin?: unknown;
};

export type SelfContactResult =
  | { ok: true; telegramId: number; chatId: number; phone: string }
  | {
      ok: false;
      reason:
        | 'not-private'
        | 'invalid-user'
        | 'wrong-chat'
        | 'forwarded-contact'
        | 'missing-contact-owner'
        | 'not-self-contact'
        | 'wrong-prompt'
        | 'invalid-phone';
    };

/**
 * Telegram may return the shared account phone with or without a leading `+`.
 * Only common visual separators are tolerated; arbitrary characters are not
 * stripped so a malformed or fabricated value cannot silently become valid.
 */
export function normalizeUzbekPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const compact = value.trim().replace(/[\s()-]/g, '');
  if (!/^\+?\d+$/.test(compact)) return null;
  let digits = compact.replace(/^\+/, '');
  if (/^\d{9}$/.test(digits)) digits = `998${digits}`;
  return /^998\d{9}$/.test(digits) ? `+${digits}` : null;
}

/**
 * Accepts only the current Telegram user's own contact sent from the exact
 * request_contact keyboard prompt. A manually forwarded, ownerless, foreign
 * or stale contact is rejected even if its displayed phone looks correct.
 */
export function verifyOwnSharedContact(
  message: TelegramContactMessage,
  expectedPromptMessageId: number,
): SelfContactResult {
  if (message.chat?.type !== 'private') return { ok: false, reason: 'not-private' };

  const telegramId = Number(message.from?.id);
  const chatId = Number(message.chat?.id);
  if (!Number.isSafeInteger(telegramId) || telegramId <= 0) return { ok: false, reason: 'invalid-user' };
  if (!Number.isSafeInteger(chatId) || chatId !== telegramId) return { ok: false, reason: 'wrong-chat' };
  if (message.forward_origin != null) return { ok: false, reason: 'forwarded-contact' };

  const contactOwnerId = Number(message.contact?.user_id);
  if (!Number.isSafeInteger(contactOwnerId) || contactOwnerId <= 0) {
    return { ok: false, reason: 'missing-contact-owner' };
  }
  if (contactOwnerId !== telegramId) return { ok: false, reason: 'not-self-contact' };

  const replyMessageId = Number(message.reply_to_message?.message_id);
  if (!Number.isSafeInteger(expectedPromptMessageId) || expectedPromptMessageId <= 0 || replyMessageId !== expectedPromptMessageId) {
    return { ok: false, reason: 'wrong-prompt' };
  }

  const phone = normalizeUzbekPhone(message.contact?.phone_number);
  if (!phone) return { ok: false, reason: 'invalid-phone' };
  return { ok: true, telegramId, chatId, phone };
}
