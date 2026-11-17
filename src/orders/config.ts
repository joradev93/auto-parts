const SECRET_PATTERN = /^[A-Za-z0-9_-]{16,58}$/;

/**
 * Order settings from the environment. ADMIN_LINK_SECRET is the secret part of
 * Jora's admin link (t.me/<bot>?start=admin_<secret>); empty turns admin
 * linking off. "admin_" + secret must fit Telegram's 64-char start parameter.
 */
export function parseOrderConfig(env: NodeJS.ProcessEnv): { adminLinkSecret: string | null } {
  const raw = env.ADMIN_LINK_SECRET?.trim() ?? '';
  if (raw === '') return { adminLinkSecret: null };
  if (!SECRET_PATTERN.test(raw)) {
    throw new Error('Invalid ADMIN_LINK_SECRET: expected 16-58 characters of A-Z a-z 0-9 _ -');
  }
  return { adminLinkSecret: raw };
}
