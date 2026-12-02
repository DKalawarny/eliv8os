/**
 * The one place the minimum password length lives. It MUST equal Supabase's
 * Auth setting `password_min_length` (set to 10 on 27 Nov 2026): a screen that
 * accepts a shorter password than the server does lets someone through the form
 * and then refuses them with the server's message.
 */
export const MIN_PASSWORD_LENGTH = 10
