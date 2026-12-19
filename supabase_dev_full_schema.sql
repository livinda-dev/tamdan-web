-- ==============================================================================
-- TAMDAN - COMPLETE DATABASE SCHEMA FOR DEV / NEW ENVIRONMENT
-- ==============================================================================
-- Run this single SQL file in the Supabase SQL Editor of your new Dev project.
-- It creates all 8 tables, foreign keys, indexes, helper functions, RLS
-- security policies, and initial seed data in the proper dependency order.
-- Safe to re-run (idempotent).
-- ==============================================================================

-- Ensure pgcrypto is available for gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ==============================================================================
-- 1. TABLES
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1.1 public.admin (Admin Dashboard Accounts)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL,
  password TEXT,
  role TEXT NOT NULL DEFAULT 'admin',
  phone_number TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true
);

-- ------------------------------------------------------------------------------
-- 1.2 public.users (Regular Web & Telegram Bot Users)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  username TEXT,
  email TEXT NOT NULL UNIQUE,
  secondary_email TEXT,
  password TEXT,
  phone_number TEXT,
  picture TEXT,
  chat_id TEXT,
  telegram_token TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  is_active BOOLEAN NOT NULL DEFAULT true,
  auth_provider TEXT NOT NULL DEFAULT 'credentials',
  is_verified BOOLEAN NOT NULL DEFAULT true,
  topic_limit INTEGER NOT NULL DEFAULT 5 CONSTRAINT users_topic_limit_check CHECK (topic_limit >= 1),
  daily_submission_count INTEGER NOT NULL DEFAULT 0,
  last_submission_date DATE DEFAULT CURRENT_DATE
);

-- ------------------------------------------------------------------------------
-- 1.3 public.topics (User News Interests)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.topics (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  topic TEXT NOT NULL,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE
);

-- ------------------------------------------------------------------------------
-- 1.4 public.news_letters (AI-Generated Daily News Digests)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.news_letters (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  news_json JSONB,
  topic_id BIGINT REFERENCES public.topics(id) ON DELETE SET NULL,
  user_id BIGINT REFERENCES public.users(id) ON DELETE CASCADE,
  is_already_send BOOLEAN NOT NULL DEFAULT false
);

-- ------------------------------------------------------------------------------
-- 1.5 public.telegram_tokens (One-Time Tokens for Linking Telegram Bot)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.telegram_tokens (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  phone_number TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT false
);

-- ------------------------------------------------------------------------------
-- 1.6 public.notification_chanels (Admin Broadcast Notifications)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_chanels (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  created_by TEXT,
  is_send BOOLEAN NOT NULL DEFAULT false
);

-- ------------------------------------------------------------------------------
-- 1.7 public.user_question (FAQs / User Inquiries & Admin Replies)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_question (
  id BIGSERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id BIGINT REFERENCES public.users(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT,
  answered_at TIMESTAMPTZ,
  answered_by TEXT,
  status TEXT NOT NULL DEFAULT 'pending' -- 'pending' | 'answered'
);

-- ------------------------------------------------------------------------------
-- 1.8 public.site_settings (Dynamic Website Branding & Footer Config)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.site_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  logo_url TEXT NOT NULL DEFAULT '/image/LogoTamdan.png',
  footer_logo_url TEXT NOT NULL DEFAULT '/image/footerLogo.png',
  address TEXT NOT NULL DEFAULT 'Bridge 2, National Road 6A, Sangkat Prek Leap, Khan Chroy Changva, Phnom Penh',
  address_map_url TEXT NOT NULL DEFAULT 'https://maps.app.goo.gl/aKbjnkyvMnWQCgsT6',
  email TEXT NOT NULL DEFAULT 'tamdan.cadt@gmail.com',
  copyright TEXT NOT NULL DEFAULT '©2025 All Rights Reserved | Capstone 2, Group 7, Generation 9 of Cambodia Academy of Digital Technology',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==============================================================================
-- 2. INDEXES
-- ==============================================================================
CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_users_phone_number ON public.users(phone_number);
CREATE INDEX IF NOT EXISTS idx_users_chat_id ON public.users(chat_id);
CREATE INDEX IF NOT EXISTS idx_topics_user_id ON public.topics(user_id);
CREATE INDEX IF NOT EXISTS idx_news_letters_user_id ON public.news_letters(user_id);
CREATE INDEX IF NOT EXISTS idx_news_letters_topic_id ON public.news_letters(topic_id);
CREATE INDEX IF NOT EXISTS idx_news_letters_created_at ON public.news_letters(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_telegram_tokens_token ON public.telegram_tokens(token);
CREATE INDEX IF NOT EXISTS idx_telegram_tokens_phone_number ON public.telegram_tokens(phone_number);
CREATE INDEX IF NOT EXISTS idx_user_question_user_id ON public.user_question(user_id);
CREATE INDEX IF NOT EXISTS idx_user_question_status ON public.user_question(status);
CREATE INDEX IF NOT EXISTS idx_user_question_created_at ON public.user_question(created_at DESC);

-- ==============================================================================
-- 3. HELPER SECURITY FUNCTIONS
-- ==============================================================================

-- Check if the currently authenticated Supabase user is an active admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin
    WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email')
      AND is_active = true
  );
$$;

-- Check if the currently authenticated Supabase user is a superadmin
CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin
    WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email')
      AND LOWER(role) = 'superadmin'
      AND is_active = true
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_superadmin() TO authenticated, service_role;

-- Helper stored procedure to create or promote an admin account
CREATE OR REPLACE FUNCTION public.upsert_admin_user(
  p_email TEXT,
  p_username TEXT,
  p_role TEXT DEFAULT 'admin',
  p_phone TEXT DEFAULT NULL,
  p_password TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  INSERT INTO public.admin (email, username, role, phone_number, password, is_active, created_at)
  VALUES (
    LOWER(TRIM(p_email)),
    TRIM(p_username),
    LOWER(TRIM(p_role)),
    p_phone,
    COALESCE(p_password, ''),
    true,
    NOW()
  )
  ON CONFLICT (email)
  DO UPDATE SET
    username = EXCLUDED.username,
    role = EXCLUDED.role,
    phone_number = COALESCE(EXCLUDED.phone_number, public.admin.phone_number),
    password = CASE WHEN p_password IS NOT NULL THEN p_password ELSE public.admin.password END,
    is_active = true;
END;
$$;

-- ==============================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

-- 4.1 public.admin
ALTER TABLE public.admin ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view admin accounts" ON public.admin;
CREATE POLICY "Admins can view admin accounts"
  ON public.admin FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins can insert admin accounts" ON public.admin;
CREATE POLICY "Admins can insert admin accounts"
  ON public.admin FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update admin accounts" ON public.admin;
CREATE POLICY "Admins can update admin accounts"
  ON public.admin FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Superadmins can delete admin accounts" ON public.admin;
CREATE POLICY "Superadmins can delete admin accounts"
  ON public.admin FOR DELETE TO authenticated
  USING (public.is_superadmin());

-- 4.2 public.users
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins full access to users" ON public.users;
CREATE POLICY "Admins full access to users"
  ON public.users FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Users can read own record" ON public.users;
CREATE POLICY "Users can read own record"
  ON public.users FOR SELECT TO authenticated
  USING (LOWER(email) = LOWER(auth.jwt() ->> 'email'));

DROP POLICY IF EXISTS "Users can update own record" ON public.users;
CREATE POLICY "Users can update own record"
  ON public.users FOR UPDATE TO authenticated
  USING (LOWER(email) = LOWER(auth.jwt() ->> 'email'))
  WITH CHECK (LOWER(email) = LOWER(auth.jwt() ->> 'email'));

DROP POLICY IF EXISTS "Allow public insert into users" ON public.users;
CREATE POLICY "Allow public insert into users"
  ON public.users FOR INSERT TO public
  WITH CHECK (true);

-- 4.3 public.topics
ALTER TABLE public.topics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own topics" ON public.topics;
CREATE POLICY "Users can view own topics"
  ON public.topics FOR SELECT TO authenticated
  USING (
    user_id IN (SELECT id FROM public.users WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email'))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Users can insert own topics" ON public.topics;
CREATE POLICY "Users can insert own topics"
  ON public.topics FOR INSERT TO authenticated
  WITH CHECK (
    user_id IN (SELECT id FROM public.users WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email'))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Users can update own topics" ON public.topics;
CREATE POLICY "Users can update own topics"
  ON public.topics FOR UPDATE TO authenticated
  USING (
    user_id IN (SELECT id FROM public.users WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email'))
    OR public.is_admin()
  )
  WITH CHECK (
    user_id IN (SELECT id FROM public.users WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email'))
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "Only admins can delete topics" ON public.topics;
CREATE POLICY "Only admins can delete topics"
  ON public.topics FOR DELETE TO authenticated
  USING (public.is_admin());

-- 4.4 public.news_letters
ALTER TABLE public.news_letters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can read news letters" ON public.news_letters;
CREATE POLICY "Anyone can read news letters"
  ON public.news_letters FOR SELECT TO public
  USING (true);

DROP POLICY IF EXISTS "Admins full access to news_letters" ON public.news_letters;
CREATE POLICY "Admins full access to news_letters"
  ON public.news_letters FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4.5 public.telegram_tokens
ALTER TABLE public.telegram_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins full access to telegram_tokens" ON public.telegram_tokens;
CREATE POLICY "Admins full access to telegram_tokens"
  ON public.telegram_tokens FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 4.6 public.notification_chanels
ALTER TABLE public.notification_chanels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view notifications" ON public.notification_chanels;
CREATE POLICY "Public can view notifications"
  ON public.notification_chanels FOR SELECT TO public
  USING (true);

DROP POLICY IF EXISTS "Admins can insert notifications" ON public.notification_chanels;
CREATE POLICY "Admins can insert notifications"
  ON public.notification_chanels FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can update notifications" ON public.notification_chanels;
CREATE POLICY "Admins can update notifications"
  ON public.notification_chanels FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admins can delete notifications" ON public.notification_chanels;
CREATE POLICY "Admins can delete notifications"
  ON public.notification_chanels FOR DELETE TO authenticated
  USING (public.is_admin());

-- 4.7 public.user_question
ALTER TABLE public.user_question ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own questions" ON public.user_question;
CREATE POLICY "Users can view their own questions"
  ON public.user_question FOR SELECT TO authenticated
  USING (
    user_id IN (SELECT id FROM public.users WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email'))
  );

DROP POLICY IF EXISTS "Users can insert their own questions" ON public.user_question;
CREATE POLICY "Users can insert their own questions"
  ON public.user_question FOR INSERT TO authenticated
  WITH CHECK (
    user_id IN (SELECT id FROM public.users WHERE LOWER(email) = LOWER(auth.jwt() ->> 'email'))
  );

DROP POLICY IF EXISTS "Admins can view and update all questions" ON public.user_question;
CREATE POLICY "Admins can view and update all questions"
  ON public.user_question FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

GRANT ALL ON public.user_question TO service_role;
GRANT SELECT, INSERT ON public.user_question TO authenticated;
GRANT ALL ON SEQUENCE public.user_question_id_seq TO authenticated, service_role;

-- 4.8 public.site_settings
ALTER TABLE public.site_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read site settings" ON public.site_settings;
CREATE POLICY "Allow public read site settings"
  ON public.site_settings FOR SELECT TO public
  USING (true);

DROP POLICY IF EXISTS "Admins can update site settings" ON public.site_settings;
CREATE POLICY "Admins can update site settings"
  ON public.site_settings FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ==============================================================================
-- 5. INITIAL SEED DATA
-- ==============================================================================

INSERT INTO public.site_settings (
  logo_url,
  footer_logo_url,
  address,
  address_map_url,
  email,
  copyright
)
SELECT
  '/image/LogoTamdan.png',
  '/image/footerLogo.png',
  'Bridge 2, National Road 6A, Sangkat Prek Leap, Khan Chroy Changva, Phnom Penh',
  'https://maps.app.goo.gl/aKbjnkyvMnWQCgsT6',
  'tamdan.cadt@gmail.com',
  '©2025 All Rights Reserved | Capstone 2, Group 7, Generation 9 of Cambodia Academy of Digital Technology'
WHERE NOT EXISTS (
  SELECT 1 FROM public.site_settings
);

-- ==============================================================================
-- 6. OPTIONAL: CREATE YOUR FIRST DEV SUPERADMIN
-- Uncomment and replace with your admin email after creating the user in
-- Supabase Authentication -> Users.
-- ==============================================================================
-- SELECT public.upsert_admin_user('your-admin@example.com', 'Dev Admin', 'superadmin');
