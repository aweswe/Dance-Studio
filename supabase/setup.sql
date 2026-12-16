-- ════════════════════════════════════════════════════════════════
-- Rhythmzz Academy — Supabase setup (combined)
-- Generated from supabase/migrations/0001–0021.
-- Run ONCE in Supabase Dashboard → SQL Editor → paste all → Run.
-- Safe to re-run: IF NOT EXISTS / DROP POLICY IF EXISTS / guards.
-- NEVER apply supabase/rhythmzz-supabase-backup/ (stale fees/slugs).
-- ════════════════════════════════════════════════════════════════

-- 001_create_tables.sql
-- Enable necessary extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Enums
DO $$ BEGIN
    CREATE TYPE user_role AS ENUM ('admin', 'instructor', 'student');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE attendance_status AS ENUM ('present', 'absent', 'leave');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE payment_source AS ENUM ('razorpay', 'cash', 'upi_offline');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE batch_status AS ENUM ('active', 'paused', 'full');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE rental_status AS ENUM ('pending', 'confirmed', 'cancelled');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE gallery_type AS ENUM ('photo', 'video');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Sequence for student ID
CREATE SEQUENCE IF NOT EXISTS student_id_seq START 1;

-- updated_at trigger function
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. users
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    role user_role NOT NULL DEFAULT 'student',
    created_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE users IS 'User profiles linked to Supabase Auth';

-- 2. programmes
CREATE TABLE IF NOT EXISTS programmes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT,
    includes TEXT[],
    fees_monthly INT,
    fees_quarterly INT,
    age_group TEXT,
    is_active BOOLEAN DEFAULT true,
    sort_order INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE programmes IS 'Dance programmes offered by the academy';
DROP TRIGGER IF EXISTS update_programmes_updated_at ON programmes;
CREATE TRIGGER update_programmes_updated_at BEFORE UPDATE ON programmes FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 3. instructors
CREATE TABLE IF NOT EXISTS instructors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    role TEXT, -- app selects instructors.role; default set by the app on insert
    photo_url TEXT,
    bio TEXT,
    certifications TEXT[],
    email TEXT,
    phone TEXT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE instructors IS 'Instructor profiles';
DROP TRIGGER IF EXISTS update_instructors_updated_at ON instructors;
CREATE TRIGGER update_instructors_updated_at BEFORE UPDATE ON instructors FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4. batches
CREATE TABLE IF NOT EXISTS batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    programme_id UUID REFERENCES programmes(id) ON DELETE CASCADE,
    instructor_id UUID REFERENCES instructors(id) ON DELETE SET NULL,
    days TEXT[],
    time_start TIME,
    time_end TIME,
    capacity INT NOT NULL DEFAULT 0,
    enrolled_count INT DEFAULT 0,
    status batch_status DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE batches IS 'Batches/classes for each programme';
DROP TRIGGER IF EXISTS update_batches_updated_at ON batches;
CREATE TRIGGER update_batches_updated_at BEFORE UPDATE ON batches FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. students
CREATE TABLE IF NOT EXISTS students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    phone TEXT UNIQUE,
    email TEXT,
    programme_id UUID REFERENCES programmes(id) ON DELETE SET NULL,
    batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
    student_id_display TEXT UNIQUE,
    status TEXT DEFAULT 'active',
    join_date DATE DEFAULT CURRENT_DATE,
    profile_photo_url TEXT,
    display_name TEXT,
    parent_name TEXT,
    parent_phone TEXT,
    parent_relationship TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE students ADD COLUMN IF NOT EXISTS parent_name TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS parent_phone TEXT;
ALTER TABLE students ADD COLUMN IF NOT EXISTS parent_relationship TEXT;
COMMENT ON TABLE students IS 'Student profiles and enrollment details';

-- Trigger for auto-generating student_id_display
CREATE OR REPLACE FUNCTION generate_student_id_display()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.student_id_display IS NULL THEN
        NEW.student_id_display := 'RHY-' || LPAD(nextval('student_id_seq')::TEXT, 4, '0');
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS set_student_id_display ON students;
CREATE TRIGGER set_student_id_display BEFORE INSERT ON students FOR EACH ROW EXECUTE FUNCTION generate_student_id_display();
DROP TRIGGER IF EXISTS update_students_updated_at ON students;
CREATE TRIGGER update_students_updated_at BEFORE UPDATE ON students FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 6. attendance
CREATE TABLE IF NOT EXISTS attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES students(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES batches(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    status attendance_status NOT NULL,
    marked_by UUID REFERENCES instructors(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(student_id, date)
);
COMMENT ON TABLE attendance IS 'Daily attendance records per student';

-- 8. payment_orders
CREATE TABLE IF NOT EXISTS payment_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    razorpay_order_id TEXT UNIQUE,
    amount INT NOT NULL,
    currency TEXT DEFAULT 'INR',
    status TEXT DEFAULT 'created',
    webhook_payload JSONB,
    programme_id UUID REFERENCES programmes(id) ON DELETE SET NULL,
    batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
    student_name TEXT,
    student_phone TEXT,
    student_email TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE payment_orders IS 'Payment initiation orders (Razorpay)';
DROP TRIGGER IF EXISTS update_payment_orders_updated_at ON payment_orders;
CREATE TRIGGER update_payment_orders_updated_at BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 7. fee_payments
CREATE TABLE IF NOT EXISTS fee_payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    amount INT NOT NULL,
    source payment_source NOT NULL,
    razorpay_payment_id TEXT,
    payment_order_id UUID REFERENCES payment_orders(id) ON DELETE SET NULL,
    receipt_url TEXT,
    notes TEXT,
    paid_at TIMESTAMPTZ DEFAULT now(),
    created_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE fee_payments IS 'Completed fee payments records';

-- 9. broadcast_logs
CREATE TABLE IF NOT EXISTS broadcast_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message TEXT NOT NULL,
    template_name TEXT,
    recipients JSONB,
    recipient_count INT DEFAULT 0,
    sent_by UUID REFERENCES users(id) ON DELETE SET NULL,
    sent_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE broadcast_logs IS 'WhatsApp/SMS broadcast message logs';

-- 10. studio_rentals
CREATE TABLE IF NOT EXISTS studio_rentals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    preferred_date DATE NOT NULL,
    preferred_time_start TIME NOT NULL,
    preferred_time_end TIME NOT NULL,
    status rental_status DEFAULT 'pending',
    admin_notes TEXT,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE studio_rentals IS 'Studio rental requests from users';
DROP TRIGGER IF EXISTS update_studio_rentals_updated_at ON studio_rentals;
CREATE TRIGGER update_studio_rentals_updated_at BEFORE UPDATE ON studio_rentals FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 11. gallery
CREATE TABLE IF NOT EXISTS gallery (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    url TEXT NOT NULL,
    thumbnail_url TEXT,
    type gallery_type NOT NULL,
    title TEXT,
    tags TEXT[],
    programme_id UUID REFERENCES programmes(id) ON DELETE SET NULL,
    is_visible BOOLEAN DEFAULT true,
    sort_order INT DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE gallery IS 'Media gallery for the public website';

-- 12. site_content
CREATE TABLE IF NOT EXISTS site_content (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content_key TEXT UNIQUE NOT NULL,
    content_value JSONB,
    updated_at TIMESTAMPTZ DEFAULT now(),
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);
COMMENT ON TABLE site_content IS 'Dynamic CMS content for the website';
DROP TRIGGER IF EXISTS update_site_content_updated_at ON site_content;
CREATE TRIGGER update_site_content_updated_at BEFORE UPDATE ON site_content FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 13. kuchipudi_progress
CREATE TABLE IF NOT EXISTS kuchipudi_progress (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    student_id UUID UNIQUE REFERENCES students(id) ON DELETE CASCADE,
    current_level TEXT DEFAULT 'foundation',
    modules_completed JSONB DEFAULT '[]',
    certificate_urls JSONB DEFAULT '{}',
    updated_at TIMESTAMPTZ DEFAULT now(),
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);
COMMENT ON TABLE kuchipudi_progress IS 'Progress tracking for Kuchipudi students';
DROP TRIGGER IF EXISTS update_kuchipudi_progress_updated_at ON kuchipudi_progress;
CREATE TRIGGER update_kuchipudi_progress_updated_at BEFORE UPDATE ON kuchipudi_progress FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 14. blog_posts
CREATE TABLE IF NOT EXISTS blog_posts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    content TEXT,
    excerpt TEXT,
    cover_image_url TEXT,
    meta_description TEXT,
    tags TEXT[],
    is_published BOOLEAN DEFAULT false,
    published_at TIMESTAMPTZ,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);
COMMENT ON TABLE blog_posts IS 'Blog posts for the website';
DROP TRIGGER IF EXISTS update_blog_posts_updated_at ON blog_posts;
CREATE TRIGGER update_blog_posts_updated_at BEFORE UPDATE ON blog_posts FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- 002_create_indexes.sql

-- Students
CREATE INDEX IF NOT EXISTS idx_students_programme_id ON students(programme_id);
CREATE INDEX IF NOT EXISTS idx_students_batch_id ON students(batch_id);
CREATE INDEX IF NOT EXISTS idx_students_phone ON students(phone);
CREATE INDEX IF NOT EXISTS idx_students_status ON students(status);
CREATE INDEX IF NOT EXISTS idx_students_auth_id ON students(auth_id);
CREATE INDEX IF NOT EXISTS idx_students_active ON students(status) WHERE status = 'active';

-- Attendance
CREATE INDEX IF NOT EXISTS idx_attendance_student_date_desc ON attendance(student_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_batch_date_desc ON attendance(batch_id, date DESC);

-- Fee Payments
CREATE INDEX IF NOT EXISTS idx_fee_payments_student_created_desc ON fee_payments(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fee_payments_source ON fee_payments(source);

-- Payment Orders
CREATE INDEX IF NOT EXISTS idx_payment_orders_razorpay_order_id ON payment_orders(razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_student_phone ON payment_orders(student_phone);
CREATE INDEX IF NOT EXISTS idx_payment_orders_status ON payment_orders(status);

-- Batches
CREATE INDEX IF NOT EXISTS idx_batches_programme_id ON batches(programme_id);
CREATE INDEX IF NOT EXISTS idx_batches_instructor_id ON batches(instructor_id);
CREATE INDEX IF NOT EXISTS idx_batches_status ON batches(status);

-- Gallery
CREATE INDEX IF NOT EXISTS idx_gallery_visible_sort ON gallery(is_visible, sort_order);
CREATE INDEX IF NOT EXISTS idx_gallery_programme_id ON gallery(programme_id);
CREATE INDEX IF NOT EXISTS idx_gallery_visible_only ON gallery(is_visible) WHERE is_visible = true;

-- Blog Posts
CREATE INDEX IF NOT EXISTS idx_blog_posts_slug ON blog_posts(slug);
CREATE INDEX IF NOT EXISTS idx_blog_posts_published ON blog_posts(is_published, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_blog_posts_published_only ON blog_posts(is_published) WHERE is_published = true;

-- Site Content
CREATE INDEX IF NOT EXISTS idx_site_content_key ON site_content(content_key);

-- Studio Rentals
CREATE INDEX IF NOT EXISTS idx_studio_rentals_status ON studio_rentals(status);
CREATE INDEX IF NOT EXISTS idx_studio_rentals_preferred_date ON studio_rentals(preferred_date);

-- Kuchipudi Progress
CREATE INDEX IF NOT EXISTS idx_kuchipudi_progress_student_id ON kuchipudi_progress(student_id);


-- 003_rls_policies.sql

-- Helper function for role
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS TEXT AS $$
  SELECT role::TEXT FROM public.users WHERE id = (SELECT auth.uid())
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '';

-- Enable RLS
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE programmes ENABLE ROW LEVEL SECURITY;
ALTER TABLE instructors ENABLE ROW LEVEL SECURITY;
ALTER TABLE batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE fee_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE broadcast_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio_rentals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gallery ENABLE ROW LEVEL SECURITY;
ALTER TABLE site_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE kuchipudi_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE blog_posts ENABLE ROW LEVEL SECURITY;

-- 1. users
DROP POLICY IF EXISTS users_read_own ON users;
CREATE POLICY users_read_own ON users FOR SELECT USING (id = (SELECT auth.uid()));
DROP POLICY IF EXISTS users_read_admin ON users;
CREATE POLICY users_read_admin ON users FOR SELECT USING (public.get_user_role() = 'admin');

-- 2. programmes
DROP POLICY IF EXISTS programmes_read_active ON programmes;
CREATE POLICY programmes_read_active ON programmes FOR SELECT USING (is_active = true OR public.get_user_role() = 'admin');
DROP POLICY IF EXISTS programmes_admin_all ON programmes;
CREATE POLICY programmes_admin_all ON programmes FOR ALL USING (public.get_user_role() = 'admin');

-- 3. batches
DROP POLICY IF EXISTS batches_read_active ON batches;
CREATE POLICY batches_read_active ON batches FOR SELECT USING (status != 'paused' OR public.get_user_role() = 'admin');
DROP POLICY IF EXISTS batches_admin_all ON batches;
CREATE POLICY batches_admin_all ON batches FOR ALL USING (public.get_user_role() = 'admin');

-- 4. instructors
DROP POLICY IF EXISTS instructors_read_active ON instructors;
CREATE POLICY instructors_read_active ON instructors FOR SELECT USING (is_active = true OR public.get_user_role() = 'admin');
DROP POLICY IF EXISTS instructors_admin_all ON instructors;
CREATE POLICY instructors_admin_all ON instructors FOR ALL USING (public.get_user_role() = 'admin');

-- 5. students
DROP POLICY IF EXISTS students_read_own ON students;
CREATE POLICY students_read_own ON students FOR SELECT USING (auth_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS students_read_instructor ON students;
CREATE POLICY students_read_instructor ON students FOR SELECT USING (
    public.get_user_role() = 'instructor' AND batch_id IN (
        SELECT id FROM batches WHERE instructor_id = (
            SELECT id FROM instructors WHERE auth_id = (SELECT auth.uid())
        )
    )
);
DROP POLICY IF EXISTS students_admin_all ON students;
CREATE POLICY students_admin_all ON students FOR ALL USING (public.get_user_role() = 'admin');

-- 6. attendance
DROP POLICY IF EXISTS attendance_read_own ON attendance;
CREATE POLICY attendance_read_own ON attendance FOR SELECT USING (
    student_id IN (SELECT id FROM students WHERE auth_id = (SELECT auth.uid()))
);
DROP POLICY IF EXISTS attendance_instructor_read_write ON attendance;
CREATE POLICY attendance_instructor_read_write ON attendance FOR ALL USING (
    public.get_user_role() = 'instructor' AND batch_id IN (
        SELECT id FROM batches WHERE instructor_id = (
            SELECT id FROM instructors WHERE auth_id = (SELECT auth.uid())
        )
    )
);
DROP POLICY IF EXISTS attendance_admin_all ON attendance;
CREATE POLICY attendance_admin_all ON attendance FOR ALL USING (public.get_user_role() = 'admin');

-- 7. fee_payments
DROP POLICY IF EXISTS fee_payments_read_own ON fee_payments;
CREATE POLICY fee_payments_read_own ON fee_payments FOR SELECT USING (
    student_id IN (SELECT id FROM students WHERE auth_id = (SELECT auth.uid()))
);
DROP POLICY IF EXISTS fee_payments_admin_all ON fee_payments;
CREATE POLICY fee_payments_admin_all ON fee_payments FOR ALL USING (public.get_user_role() = 'admin');

-- 8. payment_orders
DROP POLICY IF EXISTS payment_orders_admin_all ON payment_orders;
CREATE POLICY payment_orders_admin_all ON payment_orders FOR ALL USING (public.get_user_role() = 'admin');

-- 9. broadcast_logs
DROP POLICY IF EXISTS broadcast_logs_admin_all ON broadcast_logs;
CREATE POLICY broadcast_logs_admin_all ON broadcast_logs FOR ALL USING (public.get_user_role() = 'admin');

-- 10. studio_rentals
DROP POLICY IF EXISTS studio_rentals_insert_anon ON studio_rentals;
CREATE POLICY studio_rentals_insert_anon ON studio_rentals FOR INSERT WITH CHECK (true);
DROP POLICY IF EXISTS studio_rentals_admin_all ON studio_rentals;
CREATE POLICY studio_rentals_admin_all ON studio_rentals FOR ALL USING (public.get_user_role() = 'admin');

-- 11. gallery
DROP POLICY IF EXISTS gallery_read_visible ON gallery;
CREATE POLICY gallery_read_visible ON gallery FOR SELECT USING (is_visible = true OR public.get_user_role() = 'admin');
DROP POLICY IF EXISTS gallery_admin_all ON gallery;
CREATE POLICY gallery_admin_all ON gallery FOR ALL USING (public.get_user_role() = 'admin');

-- 12. site_content
DROP POLICY IF EXISTS site_content_read_all ON site_content;
CREATE POLICY site_content_read_all ON site_content FOR SELECT USING (true);
DROP POLICY IF EXISTS site_content_admin_all ON site_content;
CREATE POLICY site_content_admin_all ON site_content FOR ALL USING (public.get_user_role() = 'admin');

-- 13. kuchipudi_progress
DROP POLICY IF EXISTS kuchipudi_progress_read_own ON kuchipudi_progress;
CREATE POLICY kuchipudi_progress_read_own ON kuchipudi_progress FOR SELECT USING (
    student_id IN (SELECT id FROM students WHERE auth_id = (SELECT auth.uid()))
);
DROP POLICY IF EXISTS kuchipudi_progress_instructor_read ON kuchipudi_progress;
CREATE POLICY kuchipudi_progress_instructor_read ON kuchipudi_progress FOR SELECT USING (
    public.get_user_role() = 'instructor' AND student_id IN (
        SELECT id FROM students WHERE batch_id IN (
            SELECT id FROM batches WHERE instructor_id = (
                SELECT id FROM instructors WHERE auth_id = (SELECT auth.uid())
            )
        )
    )
);
DROP POLICY IF EXISTS kuchipudi_progress_admin_all ON kuchipudi_progress;
CREATE POLICY kuchipudi_progress_admin_all ON kuchipudi_progress FOR ALL USING (public.get_user_role() = 'admin');

-- 14. blog_posts
DROP POLICY IF EXISTS blog_posts_read_published ON blog_posts;
CREATE POLICY blog_posts_read_published ON blog_posts FOR SELECT USING (is_published = true OR public.get_user_role() = 'admin');
DROP POLICY IF EXISTS blog_posts_admin_all ON blog_posts;
CREATE POLICY blog_posts_admin_all ON blog_posts FOR ALL USING (public.get_user_role() = 'admin');


-- 006_features.sql
-- Batches display name, gallery storage bucket, student notices RLS.

-- 1. batches.name — display label rendered across the UI
ALTER TABLE batches ADD COLUMN IF NOT EXISTS name TEXT;

-- Backfill names for the seeded batches (fixed UUIDs = app defaults)
UPDATE batches b
SET name = v.name
FROM (VALUES
  ('a1b2c3d4-4101-4000-8000-000000000001'::uuid, 'Kids Dance · Mon–Wed 5–6 PM'),
  ('a1b2c3d4-4102-4000-8000-000000000002'::uuid, 'Kids Dance · Mon–Wed 6–7 PM'),
  ('a1b2c3d4-4103-4000-8000-000000000003'::uuid, 'Adults Dance · Mon–Wed 7–8 PM'),
  ('a1b2c3d4-4104-4000-8000-000000000004'::uuid, 'Adults Dance · Mon–Wed 8–9 PM'),
  ('a1b2c3d4-4105-4000-8000-000000000005'::uuid, 'Mind & Body Fitness · Mon–Fri 9:30–10:30 AM'),
  ('a1b2c3d4-4106-4000-8000-000000000006'::uuid, 'Kuchipudi · Fri–Sat 6:30–7:30 PM')
) AS v(id, name)
WHERE b.id = v.id AND b.name IS NULL;

-- 2. Gallery storage bucket (public read; admin uploads via server action)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('gallery', 'gallery', true, 10485760, ARRAY['image/jpeg','image/png','image/webp','video/mp4'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS gallery_storage_public_read ON storage.objects;
CREATE POLICY gallery_storage_public_read ON storage.objects FOR SELECT USING (bucket_id = 'gallery');
DROP POLICY IF EXISTS gallery_storage_authenticated_insert ON storage.objects;
CREATE POLICY gallery_storage_authenticated_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'gallery');
DROP POLICY IF EXISTS gallery_storage_authenticated_update ON storage.objects;
CREATE POLICY gallery_storage_authenticated_update ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'gallery');
DROP POLICY IF EXISTS gallery_storage_authenticated_delete ON storage.objects;
CREATE POLICY gallery_storage_authenticated_delete ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'gallery');

-- 3. Students can read broadcasts scoped to them (all / their programme / their batch)
DROP POLICY IF EXISTS broadcast_logs_students_read ON broadcast_logs;
CREATE POLICY broadcast_logs_students_read ON broadcast_logs FOR SELECT USING (
    public.get_user_role() = 'student'
    AND (
        recipients->>'scope' = 'all'
        OR (recipients->>'scope' = 'programme' AND (recipients->>'scopeId')::uuid IN (
            SELECT programme_id FROM students WHERE auth_id = (SELECT auth.uid()) AND programme_id IS NOT NULL
        ))
        OR (recipients->>'scope' = 'batch' AND (recipients->>'scopeId')::uuid IN (
            SELECT batch_id FROM students WHERE auth_id = (SELECT auth.uid()) AND batch_id IS NOT NULL
        ))
    )
);


-- 005_functions.sql

-- Dashboard Analytics Function
CREATE OR REPLACE FUNCTION get_dashboard_analytics()
RETURNS JSONB AS $$
DECLARE
    v_active_students INT;
    v_enrollments_this_month INT;
    v_enrollments_last_month INT;
    v_revenue_this_month INT;
    v_avg_attendance_this_week NUMERIC;
    v_batch_occupancy JSONB;
BEGIN
    -- Active students
    SELECT COUNT(*) INTO v_active_students FROM students WHERE status = 'active';

    -- Enrollments this month
    SELECT COUNT(*) INTO v_enrollments_this_month FROM students 
    WHERE join_date >= date_trunc('month', CURRENT_DATE);

    -- Enrollments last month
    SELECT COUNT(*) INTO v_enrollments_last_month FROM students 
    WHERE join_date >= date_trunc('month', CURRENT_DATE - INTERVAL '1 month')
    AND join_date < date_trunc('month', CURRENT_DATE);

    -- Revenue this month
    SELECT COALESCE(SUM(amount), 0) INTO v_revenue_this_month FROM fee_payments
    WHERE paid_at >= date_trunc('month', CURRENT_DATE);

    -- Avg attendance rate this week (Present / Total records * 100)
    WITH weekly_attendance AS (
        SELECT 
            SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) as present_count,
            COUNT(*) as total_count
        FROM attendance
        WHERE date >= date_trunc('week', CURRENT_DATE)
    )
    SELECT 
        CASE WHEN total_count > 0 THEN ROUND((present_count::NUMERIC / total_count::NUMERIC) * 100, 2) ELSE 0 END
    INTO v_avg_attendance_this_week
    FROM weekly_attendance;

    -- Batch occupancy
    SELECT jsonb_agg(
        jsonb_build_object(
            'batch_id', b.id,
            'programme_name', p.name,
            'capacity', b.capacity,
            'enrolled', b.enrolled_count,
            'occupancy_percentage', CASE WHEN b.capacity > 0 THEN ROUND((b.enrolled_count::NUMERIC / b.capacity::NUMERIC) * 100, 2) ELSE 0 END
        )
    ) INTO v_batch_occupancy
    FROM batches b
    JOIN programmes p ON b.programme_id = p.id
    WHERE b.status = 'active';

    RETURN jsonb_build_object(
        'active_students', v_active_students,
        'enrollments_this_month', v_enrollments_this_month,
        'enrollments_last_month', v_enrollments_last_month,
        'revenue_this_month', v_revenue_this_month,
        'avg_attendance_this_week', v_avg_attendance_this_week,
        'batch_occupancy', COALESCE(v_batch_occupancy, '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Student Attendance Summary Function
CREATE OR REPLACE FUNCTION get_student_attendance_summary(p_student_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_total_classes INT;
    v_present_count INT;
    v_absent_count INT;
    v_leave_count INT;
    v_percentage NUMERIC;
    v_last_30_days JSONB;
BEGIN
    SELECT 
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'present'),
        COUNT(*) FILTER (WHERE status = 'absent'),
        COUNT(*) FILTER (WHERE status = 'leave')
    INTO v_total_classes, v_present_count, v_absent_count, v_leave_count
    FROM attendance
    WHERE student_id = p_student_id;

    IF v_total_classes > 0 THEN
        v_percentage := ROUND((v_present_count::NUMERIC / v_total_classes::NUMERIC) * 100, 2);
    ELSE
        v_percentage := 0;
    END IF;

    SELECT jsonb_agg(
        jsonb_build_object(
            'date', date,
            'status', status
        ) ORDER BY date DESC
    ) INTO v_last_30_days
    FROM attendance
    WHERE student_id = p_student_id AND date >= CURRENT_DATE - INTERVAL '30 days';

    RETURN jsonb_build_object(
        'total_classes', COALESCE(v_total_classes, 0),
        'present_count', COALESCE(v_present_count, 0),
        'absent_count', COALESCE(v_absent_count, 0),
        'leave_count', COALESCE(v_leave_count, 0),
        'percentage', v_percentage,
        'last_30_days', COALESCE(v_last_30_days, '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Check Consecutive Absences
CREATE OR REPLACE FUNCTION check_consecutive_absences(p_student_id UUID, p_threshold INT)
RETURNS BOOLEAN AS $$
DECLARE
    v_consecutive_absences INT;
BEGIN
    WITH ordered_attendance AS (
        SELECT status
        FROM attendance
        WHERE student_id = p_student_id
        ORDER BY date DESC
        LIMIT p_threshold
    )
    SELECT COUNT(*) INTO v_consecutive_absences
    FROM ordered_attendance
    WHERE status = 'absent';

    RETURN v_consecutive_absences >= p_threshold;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Increment Batch Enrollment
CREATE OR REPLACE FUNCTION increment_batch_enrollment(p_batch_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    v_current_count INT;
    v_capacity INT;
BEGIN
    SELECT enrolled_count, capacity INTO v_current_count, v_capacity
    FROM batches
    WHERE id = p_batch_id FOR UPDATE;

    IF v_current_count >= v_capacity THEN
        RAISE EXCEPTION 'Batch is full';
    END IF;

    UPDATE batches
    SET enrolled_count = enrolled_count + 1,
        status = CASE WHEN enrolled_count + 1 >= capacity THEN 'full'::batch_status ELSE status END
    WHERE id = p_batch_id;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql;

-- Decrement Batch Enrollment
CREATE OR REPLACE FUNCTION decrement_batch_enrollment(p_batch_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    UPDATE batches
    SET enrolled_count = GREATEST(0, enrolled_count - 1),
        status = CASE WHEN enrolled_count - 1 < capacity AND status = 'full' THEN 'active'::batch_status ELSE status END
    WHERE id = p_batch_id;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql;


-- ════════════════════════════════════════════════════════════════
-- 007_security.sql — RPC privilege lockdown + gallery storage write lockdown
--
-- Before this migration, every SECURITY DEFINER function was executable
-- by PUBLIC (PostgREST exposes them anonymously): revenue/occupancy via
-- get_dashboard_analytics(), any student's attendance via
-- get_student_attendance_summary()/check_consecutive_absences(), and
-- batch-count mutation via increment/decrement_batch_enrollment().
-- Storage write policies on the gallery bucket allowed ANY authenticated
-- user (i.e., any student) to insert/update/delete studio media.
-- ════════════════════════════════════════════════════════════════

-- ── 1. Revoke default PUBLIC EXECUTE, grant only the API + service roles ──
REVOKE EXECUTE ON FUNCTION public.get_dashboard_analytics() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_student_attendance_summary(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.check_consecutive_absences(uuid, integer) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.increment_batch_enrollment(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.decrement_batch_enrollment(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_dashboard_analytics() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_student_attendance_summary(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_consecutive_absences(uuid, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_batch_enrollment(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.decrement_batch_enrollment(uuid) TO authenticated, service_role;

-- ── 2. Role-checked replacements ──
-- The webhook (service role) has no auth.uid(), so service-role calls are
-- recognized by auth.uid() IS NULL — reachable only after the revokes above.

-- Dashboard analytics: admin only
CREATE OR REPLACE FUNCTION public.get_dashboard_analytics()
RETURNS JSONB AS $$
DECLARE
    v_active_students INT;
    v_enrollments_this_month INT;
    v_enrollments_last_month INT;
    v_revenue_this_month INT;
    v_avg_attendance_this_week NUMERIC;
    v_batch_occupancy JSONB;
BEGIN
    IF public.get_user_role() <> 'admin' THEN
        RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;

    -- Active students
    SELECT COUNT(*) INTO v_active_students FROM students WHERE status = 'active';

    -- Enrollments this month
    SELECT COUNT(*) INTO v_enrollments_this_month FROM students
    WHERE join_date >= date_trunc('month', CURRENT_DATE);

    -- Enrollments last month
    SELECT COUNT(*) INTO v_enrollments_last_month FROM students
    WHERE join_date >= date_trunc('month', CURRENT_DATE - INTERVAL '1 month')
    AND join_date < date_trunc('month', CURRENT_DATE);

    -- Revenue this month
    SELECT COALESCE(SUM(amount), 0) INTO v_revenue_this_month FROM fee_payments
    WHERE paid_at >= date_trunc('month', CURRENT_DATE);

    -- Avg attendance rate this week (Present / Total records * 100)
    WITH weekly_attendance AS (
        SELECT
            SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) as present_count,
            COUNT(*) as total_count
        FROM attendance
        WHERE date >= date_trunc('week', CURRENT_DATE)
    )
    SELECT
        CASE WHEN total_count > 0 THEN ROUND((present_count::NUMERIC / total_count::NUMERIC) * 100, 2) ELSE 0 END
    INTO v_avg_attendance_this_week
    FROM weekly_attendance;

    -- Batch occupancy
    SELECT jsonb_agg(
        jsonb_build_object(
            'batch_id', b.id,
            'programme_name', p.name,
            'capacity', b.capacity,
            'enrolled', b.enrolled_count,
            'occupancy_percentage', CASE WHEN b.capacity > 0 THEN ROUND((b.enrolled_count::NUMERIC / b.capacity::NUMERIC) * 100, 2) ELSE 0 END
        )
    ) INTO v_batch_occupancy
    FROM batches b
    JOIN programmes p ON b.programme_id = p.id
    WHERE b.status = 'active';

    RETURN jsonb_build_object(
        'active_students', v_active_students,
        'enrollments_this_month', v_enrollments_this_month,
        'enrollments_last_month', v_enrollments_last_month,
        'revenue_this_month', v_revenue_this_month,
        'avg_attendance_this_week', v_avg_attendance_this_week,
        'batch_occupancy', COALESCE(v_batch_occupancy, '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

-- Student attendance summary: admin, or the student themselves
CREATE OR REPLACE FUNCTION public.get_student_attendance_summary(p_student_id UUID)
RETURNS JSONB AS $$
DECLARE
    v_total_classes INT;
    v_present_count INT;
    v_absent_count INT;
    v_leave_count INT;
    v_percentage NUMERIC;
    v_last_30_days JSONB;
BEGIN
    IF NOT (
        public.get_user_role() = 'admin'
        OR (
            public.get_user_role() = 'student'
            AND EXISTS (SELECT 1 FROM students WHERE auth_id = auth.uid() AND id = p_student_id)
        )
    ) THEN
        RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;

    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE status = 'present'),
        COUNT(*) FILTER (WHERE status = 'absent'),
        COUNT(*) FILTER (WHERE status = 'leave')
    INTO v_total_classes, v_present_count, v_absent_count, v_leave_count
    FROM attendance
    WHERE student_id = p_student_id;

    IF v_total_classes > 0 THEN
        v_percentage := ROUND((v_present_count::NUMERIC / v_total_classes::NUMERIC) * 100, 2);
    ELSE
        v_percentage := 0;
    END IF;

    SELECT jsonb_agg(
        jsonb_build_object(
            'date', date,
            'status', status
        ) ORDER BY date DESC
    ) INTO v_last_30_days
    FROM attendance
    WHERE student_id = p_student_id AND date >= CURRENT_DATE - INTERVAL '30 days';

    RETURN jsonb_build_object(
        'total_classes', COALESCE(v_total_classes, 0),
        'present_count', COALESCE(v_present_count, 0),
        'absent_count', COALESCE(v_absent_count, 0),
        'leave_count', COALESCE(v_leave_count, 0),
        'percentage', v_percentage,
        'last_30_days', COALESCE(v_last_30_days, '[]'::jsonb)
    );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

-- Consecutive absences: admin, or the student themselves
CREATE OR REPLACE FUNCTION public.check_consecutive_absences(p_student_id UUID, p_threshold INT)
RETURNS BOOLEAN AS $$
DECLARE
    v_consecutive_absences INT;
BEGIN
    IF NOT (
        public.get_user_role() = 'admin'
        OR (
            public.get_user_role() = 'student'
            AND EXISTS (SELECT 1 FROM students WHERE auth_id = auth.uid() AND id = p_student_id)
        )
    ) THEN
        RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;

    WITH ordered_attendance AS (
        SELECT status
        FROM attendance
        WHERE student_id = p_student_id
        ORDER BY date DESC
        LIMIT p_threshold
    )
    SELECT COUNT(*) INTO v_consecutive_absences
    FROM ordered_attendance
    WHERE status = 'absent';

    RETURN v_consecutive_absences >= p_threshold;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

-- Batch enrollment counters: admin, or the service role (payment webhook)
CREATE OR REPLACE FUNCTION public.increment_batch_enrollment(p_batch_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
    v_current_count INT;
    v_capacity INT;
BEGIN
    IF NOT (public.get_user_role() = 'admin' OR auth.uid() IS NULL) THEN
        RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;

    SELECT enrolled_count, capacity INTO v_current_count, v_capacity
    FROM batches
    WHERE id = p_batch_id FOR UPDATE;

    IF v_current_count >= v_capacity THEN
        RAISE EXCEPTION 'Batch is full';
    END IF;

    UPDATE batches
    SET enrolled_count = enrolled_count + 1,
        status = CASE WHEN enrolled_count + 1 >= capacity THEN 'full'::batch_status ELSE status END
    WHERE id = p_batch_id;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

CREATE OR REPLACE FUNCTION public.decrement_batch_enrollment(p_batch_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
    IF NOT (public.get_user_role() = 'admin' OR auth.uid() IS NULL) THEN
        RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;

    UPDATE batches
    SET enrolled_count = GREATEST(0, enrolled_count - 1),
        status = CASE WHEN enrolled_count - 1 < capacity AND status = 'full' THEN 'active'::batch_status ELSE status END
    WHERE id = p_batch_id;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

-- ── 3. Gallery storage: writes for admins only ──
-- (Public SELECT stays; uploads run under the admin session client.)
DROP POLICY IF EXISTS gallery_storage_authenticated_insert ON storage.objects;
DROP POLICY IF EXISTS gallery_storage_authenticated_update ON storage.objects;
DROP POLICY IF EXISTS gallery_storage_authenticated_delete ON storage.objects;
DROP POLICY IF EXISTS gallery_storage_admin_insert ON storage.objects;
DROP POLICY IF EXISTS gallery_storage_admin_update ON storage.objects;
DROP POLICY IF EXISTS gallery_storage_admin_delete ON storage.objects;
DROP POLICY IF EXISTS gallery_storage_admin_insert ON storage.objects;
CREATE POLICY gallery_storage_admin_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'gallery' AND public.get_user_role() = 'admin');
DROP POLICY IF EXISTS gallery_storage_admin_update ON storage.objects;
CREATE POLICY gallery_storage_admin_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'gallery' AND public.get_user_role() = 'admin');
DROP POLICY IF EXISTS gallery_storage_admin_delete ON storage.objects;
CREATE POLICY gallery_storage_admin_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'gallery' AND public.get_user_role() = 'admin');


-- ════════════════════════════════════════════════════════════════
-- 008_auth_provisioning.sql — keep public.users in sync with auth.users
--
-- Every role check in the app funnels through get_user_role(), which reads
-- public.users. Until now no trigger created that row, so any auth user
-- created outside the manual admin script (OTP sign-in, admin-created
-- student logins, Razorpay fulfilment) had no public.users row →
-- get_user_role() = NULL → treated as neither student nor admin.
-- This migration adds the standard Supabase handle_new_user trigger and
-- backfills every existing auth user.
-- ════════════════════════════════════════════════════════════════

-- Trigger function: create a student-role profile for every new auth user
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.users (id, role)
    VALUES (NEW.id, 'student')
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = 'public';

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill existing auth users that have no public.users row yet
INSERT INTO public.users (id, role)
SELECT u.id, 'student'
FROM auth.users u
LEFT JOIN public.users pu ON pu.id = u.id
WHERE pu.id IS NULL;


-- ══ Seed: programmes (reference fees & ages, fixed UUIDs = app defaults) ══
INSERT INTO programmes (id, name, slug, description, includes, fees_monthly, fees_quarterly, age_group, is_active, sort_order)
VALUES
  ('a1b2c3d4-4001-4000-8000-000000000001', 'Kids Dance', 'kids-dance', 'Bollywood, Hip Hop and Contemporary training for children aged 5 and above — technique, rhythm and stage confidence, taught step by step.', ARRAY['Bollywood & Hip Hop routines','Basic technique & rhythm training','Stage performance opportunities','Annual recital participation','Confidence & coordination building'], 2000, 5000, '5+ Years', true, 1),
  ('a1b2c3d4-4002-4000-8000-000000000002', 'Adults Dance', 'adults-dance', 'Bollywood, Hip Hop, Contemporary and choreography for adults aged 13 and above — from first steps to full performance pieces.', ARRAY['Bollywood choreography & trending tracks','Hip Hop foundations & isolation drills','Contemporary movement & expression','Freestyle & musicality development','No prior dance experience required'], 2500, 6500, '13+ Years', true, 2),
  ('a1b2c3d4-4003-4000-8000-000000000003', 'Mind & Body Fitness', 'mind-body-fitness', 'Zumba, Yoga, Pilates, HIIT and strength training — one hour every weekday morning to build stamina, flexibility and core strength.', ARRAY['Zumba — high-calorie-burn dance fitness','Hatha & Vinyasa Yoga for flexibility','Core conditioning & posture alignment','Breathwork & guided stress relief','Suitable for all fitness levels'], 2500, 6500, '13+ Years', true, 3),
  ('a1b2c3d4-4004-4000-8000-000000000004', 'Kuchipudi Classical', 'kuchipudi', 'Level-based classical Kuchipudi training — Foundation through Advanced — adavus, jathis, hastas and abhinaya taught the traditional way.', ARRAY['Structured curriculum: Foundation → Intermediate → Advanced','Adavus (basic steps) & Jathis (rhythmic patterns)','Asamyuta & Samyuta Hastas (hand gestures)','Abhinaya (facial expression & storytelling)','Stage performance & Arangetram preparation'], 2000, 5000, '5+ Years', true, 4)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name, description = EXCLUDED.description, includes = EXCLUDED.includes,
  fees_monthly = EXCLUDED.fees_monthly, fees_quarterly = EXCLUDED.fees_quarterly,
  age_group = EXCLUDED.age_group, sort_order = EXCLUDED.sort_order;

-- ══ Seed: instructors (fixed UUIDs, guarded by name) ══
INSERT INTO instructors (id, name, role, bio, certifications, is_active)
SELECT v.* FROM (VALUES
  ('a1b2c3d4-5001-4000-8000-000000000001'::uuid, 'Nitish', 'Founder & Artistic Director', 'Founder of Rhythmzz Academy. 15+ years of teaching, 5,000+ students trained in Bollywood, Hip Hop and Contemporary. ISPTD-certified; represented India at the nATFEST International Contemporary Dance Festival, Sri Lanka 2017.', ARRAY['ISPTD Certified','nATFEST International Festival, Sri Lanka 2017','15+ Years Teaching Experience'], true),
  ('a1b2c3d4-5002-4000-8000-000000000002'::uuid, 'Deepak', 'Kids Dance Instructor', 'Leads the Kids Dance programme — Bollywood and Hip Hop fundamentals, choreography and stage confidence for children aged 5 and above. Mon–Wed, 5 to 7 PM.', ARRAY['Bollywood & Hip Hop Specialist'], true),
  ('a1b2c3d4-5003-4000-8000-000000000003'::uuid, 'Kajal', 'Kids Dance Instructor', 'Kids Dance instructor — 6 to 7 PM batch, Mon–Wed.', ARRAY['Kids Dance Specialist'], true),
  ('a1b2c3d4-5004-4000-8000-000000000004'::uuid, 'Pranith', 'Adults Dance Instructor', 'Adults Dance instructor — 8 to 9 PM batch, Mon–Wed.', ARRAY['Bollywood Choreography'], true),
  ('a1b2c3d4-5005-4000-8000-000000000005'::uuid, 'Shailaja', 'Mind & Body Fitness Instructor', 'Runs the Mind & Body Fitness programme — Zumba, Yoga, Pilates, HIIT and strength training every weekday morning, 9:30 to 10:30 AM.', ARRAY['Zumba Certified','Yoga Instructor'], true),
  ('a1b2c3d4-5006-4000-8000-000000000006'::uuid, 'Srusti', 'Kuchipudi Classical Instructor', 'Certified Kuchipudi instructor guiding students from Foundation to Advanced level through adavus, jathis, hastas and abhinaya. Fri–Sat, 6:30 to 7:30 PM.', ARRAY['Certified Kuchipudi Instructor'], true)
) AS v(id, name, role, bio, certifications, is_active)
WHERE NOT EXISTS (SELECT 1 FROM instructors i WHERE i.name = v.name);

-- ══ Seed: batches (reference windows, fixed UUIDs = app defaults) ══
INSERT INTO batches (id, name, programme_id, instructor_id, days, time_start, time_end, capacity, enrolled_count, status)
SELECT v.* FROM (VALUES
  ('a1b2c3d4-4101-4000-8000-000000000001'::uuid, 'Kids Dance · Mon–Wed 5–6 PM', 'a1b2c3d4-4001-4000-8000-000000000001'::uuid, 'a1b2c3d4-5002-4000-8000-000000000002'::uuid, ARRAY['Monday','Tuesday','Wednesday'], '17:00:00'::time, '18:00:00'::time, 25, 16, 'active'::batch_status),
  ('a1b2c3d4-4102-4000-8000-000000000002'::uuid, 'Kids Dance · Mon–Wed 6–7 PM', 'a1b2c3d4-4001-4000-8000-000000000001'::uuid, 'a1b2c3d4-5003-4000-8000-000000000003'::uuid, ARRAY['Monday','Tuesday','Wednesday'], '18:00:00'::time, '19:00:00'::time, 25, 15, 'active'::batch_status),
  ('a1b2c3d4-4103-4000-8000-000000000003'::uuid, 'Adults Dance · Mon–Wed 7–8 PM', 'a1b2c3d4-4002-4000-8000-000000000002'::uuid, 'a1b2c3d4-5001-4000-8000-000000000001'::uuid, ARRAY['Monday','Tuesday','Wednesday'], '19:00:00'::time, '20:00:00'::time, 30, 20, 'active'::batch_status),
  ('a1b2c3d4-4104-4000-8000-000000000004'::uuid, 'Adults Dance · Mon–Wed 8–9 PM', 'a1b2c3d4-4002-4000-8000-000000000002'::uuid, 'a1b2c3d4-5004-4000-8000-000000000004'::uuid, ARRAY['Monday','Tuesday','Wednesday'], '20:00:00'::time, '21:00:00'::time, 30, 14, 'active'::batch_status),
  ('a1b2c3d4-4105-4000-8000-000000000005'::uuid, 'Mind & Body Fitness · Mon–Fri 9:30–10:30 AM', 'a1b2c3d4-4003-4000-8000-000000000003'::uuid, 'a1b2c3d4-5005-4000-8000-000000000005'::uuid, ARRAY['Monday','Tuesday','Wednesday','Thursday','Friday'], '09:30:00'::time, '10:30:00'::time, 25, 15, 'active'::batch_status),
  ('a1b2c3d4-4106-4000-8000-000000000006'::uuid, 'Kuchipudi · Fri–Sat 6:30–7:30 PM', 'a1b2c3d4-4004-4000-8000-000000000004'::uuid, 'a1b2c3d4-5006-4000-8000-000000000006'::uuid, ARRAY['Friday','Saturday'], '18:30:00'::time, '19:30:00'::time, 15, 8, 'active'::batch_status)
) AS v(id, name, programme_id, instructor_id, days, time_start, time_end, capacity, enrolled_count, status)
WHERE NOT EXISTS (SELECT 1 FROM batches b WHERE b.id = v.id);

-- ══ Seed: site content (stats + reference FAQs + testimonials) ══
-- Key names match the app's data layer: getStats() reads stats_% scalar rows,
-- getFAQs() reads 'faqs', getTestimonials() reads 'testimonials'.
DELETE FROM site_content WHERE content_key IN ('faq', 'stats'); -- drop any legacy keys
INSERT INTO site_content (content_key, content_value)
VALUES
  ('stats_students', '"5000+"'::jsonb),
  ('stats_years', '"15+"'::jsonb),
  ('stats_programmes', '"4"'::jsonb),
  ('stats_awards', '"3"'::jsonb),
  ('faqs', $json$[
    {"question": "Where are dance classes near Sainikpuri?", "answer": "Rhythmzz Academy of Dance is at Neredmet X Road Bus Stop, just 8 to 12 minutes from Sainikpuri by drive. We offer Kids Dance, Adults Dance, Mind and Body Fitness and Kuchipudi Classical. Call +91 90529 80859 to book a free trial."},
    {"question": "Is there a free trial class for dance classes in Secunderabad?", "answer": "Yes. Rhythmzz Academy of Dance offers one free trial class for all new students. No registration fee. Call or WhatsApp +91 90529 80859 to book your trial class."},
    {"question": "What are the dance class fees at Rhythmzz Academy?", "answer": "Kids Dance: 2000 rupees per month or 5000 rupees per quarter. Adults Dance: 2500 rupees per month or 6500 rupees per quarter. Mind and Body Fitness: 2500 rupees per month or 6500 rupees per quarter. Kuchipudi Classical: 2000 rupees per month or 5000 rupees per quarter. No registration fee."},
    {"question": "Does Rhythmzz offer Kuchipudi classes near AS Rao Nagar?", "answer": "Yes. Rhythmzz Academy of Dance offers certified Kuchipudi Classical Dance classes at Neredmet X Road, about 10 to 14 minutes from AS Rao Nagar. Classes run every Friday and Saturday 6:30 to 7:30 PM. Taught by Srusti, a certified Kuchipudi instructor."},
    {"question": "Are there Zumba classes near Neredmet?", "answer": "Yes. Rhythmzz Academy of Dance offers Zumba as part of the Mind and Body Fitness programme at Neredmet X Road, Secunderabad. Classes run Monday to Friday, 9:30 to 10:30 AM. 2500 rupees per month."},
    {"question": "Can I rent a dance studio in Secunderabad?", "answer": "Yes. Rhythmzz Academy of Dance offers studio rental at Neredmet X Road, Secunderabad. Rates are 1000 rupees per hour on weekdays and 1500 rupees per hour on weekends. The studio is fully air-conditioned with mirrors, a dance floor, and a sound system. WhatsApp +91 90529 80859 to check availability."},
    {"question": "Which areas does Rhythmzz Academy serve?", "answer": "Rhythmzz Academy of Dance at Neredmet X Road serves students from Sainikpuri, AS Rao Nagar, Yapral, Malkajgiri, Hastinapuri, Kapra and surrounding areas in Secunderabad and East Hyderabad. Most students are within 15 minutes by drive."}
  ]$json$::jsonb),
  ('testimonials', $json$[
    {
        "name": "Vidya M",
        "quote": "Training with the fitness faculty here has been such a refreshing experience. They don't just count reps; they genuinely understand people, their bodies, their limitations, and their goals. What makes Rhythmzz stand out is their ability to push you beyond your comfort zone while still making you feel supported and confident. Her sessions are thoughtfully planned, never monotonous, and pay close attention to technique and form. I’ve noticed not just physical changes, but also a better sense of strength, discipline, and confidence.",
        "programme": "Adults Fitness & Dance · Secunderabad",
        "rating": 5,
        "category": "student",
        "highlight": "Fitness & Form"
    },
    {
        "name": "Meghna Menon",
        "quote": "Wonderful experience! The instructors are very good in their respective fields of dance and the management was very friendly, patient, and explained everything from A to Z. I joined here as a student and now it's been years of attending Rhythmzz — this has become more than a dance group for me, it's like my second home.",
        "programme": "Adults Dance · Secunderabad",
        "rating": 5,
        "category": "student",
        "highlight": "Second Home"
    },
    {
        "name": "A J",
        "quote": "Awesome experience at Rhythmzz! I enrolled my son when he was 5 and it's been a year now. I can see a real transformation in my child, slowly learning and growing. The studio looks great with an awesome instructor who has great bonding with kids and knows how to deal with children of different age groups. Classes start with proper warm-up and stretching exercises which helps them in dance. My son enjoys his dance class and productively uses his evening time instead of spending it on mobile or TV. Happy Mom and Happy Son!",
        "programme": "Parents · Kids Dance (Age 5)",
        "rating": 5,
        "category": "parent",
        "highlight": "Kids Confidence"
    },
    {
        "name": "Johannah Sparshica",
        "quote": "Rhythmzz Academy of Dance is really the best platform where you transform yourself — firstly with dance, then your personality and overall confidence! Lovely instructors, friendly people, various dance forms, the location is so convenient behind Neredmet bus stop, and the batch timings are very suitable. Loved it!",
        "programme": "Student · Dance & Personality",
        "rating": 5,
        "category": "student",
        "highlight": "Transformation"
    },
    {
        "name": "Datla Sowdeepya",
        "quote": "Classical dance classes are amazing! The instructor is very patient, meticulous with mudras and footwork, and ensures every student grasps the rhythmic nuances and padabhedas. Love dancing here every week.",
        "programme": "Classical Kathak · Secunderabad",
        "rating": 5,
        "category": "student",
        "highlight": "Classical Arts"
    },
    {
        "name": "Karimulla Baba Shaik",
        "quote": "Best academy to join. They maintain strict hygiene and safety precautions with clean wooden flooring. The faculties are very interactive, patient, and encouraging with beginners. Thank you Rhythmzz!",
        "programme": "Adults Dance · Studio Member",
        "rating": 5,
        "category": "student",
        "highlight": "Hygiene & Safety"
    },
    {
        "name": "Shruthi Saneri",
        "quote": "The best place to learn dance in Secunderabad! The instructors are more like family to me. I love the way they break down complex choreography into simple, digestible counts so anyone can pick it up with ease.",
        "programme": "Dance Student · Secunderabad",
        "rating": 5,
        "category": "student",
        "highlight": "Family Vibe"
    },
    {
        "name": "Priya Sharma",
        "quote": "Rhythmzz Academy of Dance is fantastic! My 7-year-old daughter is learning classical dance here, and the dedication and individual attention given to each child is remarkable. Her rhythm sense, stage confidence, and posture have improved tremendously. Highly recommend for kids!",
        "programme": "Parents · Kids Dance (Age 7)",
        "rating": 5,
        "category": "parent",
        "highlight": "Discipline"
    },
    {
        "name": "Rajesh Kumar",
        "quote": "Best dance studio in Sainikpuri. The infrastructure is top-notch with professional sprung wooden flooring and full-length mirrors. I joined the adult Zumba and weekend fitness batches, and the calorie burn and energy are incredible.",
        "programme": "Adults Fitness & Zumba · Sainikpuri",
        "rating": 5,
        "category": "student",
        "highlight": "High Energy"
    },
    {
        "name": "Ananya Reddy",
        "quote": "Amazing place to learn western and contemporary dance. The choreographers are very patient and professional. The studio ambience, acoustic sound system, and lighting make every rehearsal feel like a live stage performance.",
        "programme": "Western & Contemporary · Secunderabad",
        "rating": 5,
        "category": "student",
        "highlight": "Stage Ambience"
    },
    {
        "name": "Karthik Rao",
        "quote": "Joined for adult hip-hop and choreography classes. Great batches, well-structured curriculum, and very friendly desk management. The fee structure is very reasonable for the quality of training provided.",
        "programme": "Adults Hip-Hop & Choreography",
        "rating": 5,
        "category": "student",
        "highlight": "Urban Beats"
    },
    {
        "name": "Sneha Latha",
        "quote": "My son has been attending the kids' creative movement and Bollywood batch for 6 months now. His confidence has grown tremendously. The studio maintains high standards of discipline, child safety, and stage readiness.",
        "programme": "Parents · Kids Creative Movement",
        "rating": 5,
        "category": "parent",
        "highlight": "Stage Readiness"
    },
    {
        "name": "Vikramaditya Varma",
        "quote": "Professional management and exceptional training quality. The classical dance training here is authentic, rigorous, and deeply inspiring. Proud to have my children enrolled at Rhythmzz.",
        "programme": "Parents · Classical Dance Lineage",
        "rating": 5,
        "category": "parent",
        "highlight": "Authentic Lineage"
    },
    {
        "name": "Divya Nambiar",
        "quote": "The yoga and fitness sessions are extremely rejuvenating. Clean studio space, wonderful acoustics, and expert trainers who focus on proper posture, breathing, and flexibility.",
        "programme": "Yoga & Mind-Body Fitness",
        "rating": 5,
        "category": "student",
        "highlight": "Flexibility & Posture"
    },
    {
        "name": "Manish Gupta",
        "quote": "Used the studio rental for a professional choreography video shoot. The ambient DMX club lighting, sprung wooden floor, and 45-foot mirror array were perfect. The desk staff was punctual and very helpful.",
        "programme": "Studio Rental & Video Production",
        "rating": 5,
        "category": "student",
        "highlight": "Sprung Floor"
    },
    {
        "name": "Swathi Rao",
        "quote": "One of the finest dance academies in Secunderabad. Structured grading, transparent fee policies, and wonderful annual recitals organized for students to showcase their talent on real auditorium stages.",
        "programme": "Diploma Student · Secunderabad",
        "rating": 5,
        "category": "student",
        "highlight": "Annual Recitals"
    },
    {
        "name": "Rahul Varma",
        "quote": "Fantastic vibe! The instructors make even complete beginners feel comfortable. I started with zero dance experience and now I can comfortably groove in sync without feeling awkward or hesitant.",
        "programme": "Beginners Adults Dance · Sainikpuri",
        "rating": 5,
        "category": "student",
        "highlight": "Beginner Friendly"
    },
    {
        "name": "Meena Sundaram",
        "quote": "Exceptional academy! The classical training under traditional guru guidance is outstanding. My daughter loves going to class every single week and looks forward to every session.",
        "programme": "Parents · Classical Foundations",
        "rating": 5,
        "category": "parent",
        "highlight": "Traditional Art"
    },
    {
        "name": "Sandeep Goud",
        "quote": "Very well maintained studio near Neredmet X Road. Ample parking, air-conditioned practice rooms, and dedicated batch timings. Top marks for studio cleanliness, sound quality, and floor shock absorption!",
        "programme": "Adults Dance · Neredmet Studio",
        "rating": 5,
        "category": "student",
        "highlight": "Studio Acoustics"
    },
    {
        "name": "Nikhila Reddy",
        "quote": "The sibling discount plan made it very affordable for both my kids to learn dance together. Excellent customer service from the academy desk and very respectful trainers.",
        "programme": "Parents · Sibling Dance Package",
        "rating": 5,
        "category": "parent",
        "highlight": "Sibling Value"
    },
    {
        "name": "Tarun Sharma",
        "quote": "Top-class audio equipment and wooden flooring that absorbs impact properly. Safe on joints during rigorous jumps and turns. Best rehearsal space in the twin cities.",
        "programme": "Contemporary Dance · Rehearsal Member",
        "rating": 5,
        "category": "student",
        "highlight": "Joint Safety"
    },
    {
        "name": "Lavanya Prasad",
        "quote": "Very structured curriculum with regular progress updates and event participation opportunities. They actually teach dance technique rather than just random song steps.",
        "programme": "Parents · Kids Dance (Age 8)",
        "rating": 5,
        "category": "parent",
        "highlight": "Structured Learning"
    },
    {
        "name": "Naveen Kumar",
        "quote": "Joined the weekend adult batch. Great way to de-stress after a hectic work week. Highly skilled trainers, great crowd, and a welcoming community atmosphere.",
        "programme": "Weekend Adults Batch · Sainikpuri",
        "rating": 5,
        "category": "student",
        "highlight": "Stress Relief"
    },
    {
        "name": "Blue Stone",
        "quote": "Good place for all who love dancing to learn properly. Centrally located and easily reachable behind Neredmet X Road bus stop. Dedicated instructors round the clock from Monday to Friday with structured learning assured.",
        "programme": "Dance Member · Neredmet X Road",
        "rating": 4,
        "category": "student",
        "highlight": "Central Location"
    }
]$json$::jsonb)
ON CONFLICT (content_key) DO UPDATE SET content_value = EXCLUDED.content_value;

-- ══ Admin user — run AFTER creating the admin login in Authentication ══
-- In Supabase Dashboard: Authentication → Add user → Email + Password.
-- Then copy the new user's UUID and run:
--   INSERT INTO public.users (id, role) VALUES ('<paste-auth-uid>', 'admin')
--   ON CONFLICT (id) DO UPDATE SET role = 'admin';


-- ══ Realtime: live updates for dashboards ══
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE attendance; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE fee_payments; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE studio_rentals; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE students; EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ══ Fee ledger: monthly coverage ══
-- for_month marks which calendar month a payment covers. Backfill assumes
-- each historical payment covered its paid_at month (note when real data
-- needs correcting).
ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS for_month DATE NULL;
UPDATE fee_payments SET for_month = date_trunc('month', paid_at)::date WHERE for_month IS NULL;
CREATE INDEX IF NOT EXISTS idx_fee_payments_student_month ON fee_payments (student_id, for_month);

-- ══ Family-accounts prerequisite: drop phone uniqueness ══
-- Two siblings may share a parent's phone number. The non-unique
-- idx_students_phone (0002) already exists, so lookups stay fast.
ALTER TABLE students DROP CONSTRAINT IF EXISTS students_phone_key;


-- ══ Default grants (platform parity) ══
-- Supabase's hosted platform grants table privileges to anon/authenticated/
-- service_role by default; local `supabase start` does not. RLS still gates
-- every row, so this mirrors platform behaviour exactly and keeps local and
-- production equal. Functions are NOT included: 0006_security revokes and
-- regrants each RPC explicitly, and a blanket ROUTINES grant would undo it.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;


-- ══ Payment order policies: anon checkout + student portal checkout ══
-- payment_orders was admin-only. These open exactly the two checkout
-- paths the app needs:
--   • enrol flow (anonymous visitor): create an order with no student row
--   • student portal: a logged-in student pays their own month
-- Rows remain invisible to both roles (no SELECT policy) — the order id
-- travels in the Razorpay checkout, and fulfilment runs as service_role.

DROP POLICY IF EXISTS payment_orders_anon_insert ON payment_orders;
DROP POLICY IF EXISTS payment_orders_anon_insert ON payment_orders;
CREATE POLICY payment_orders_anon_insert ON payment_orders FOR INSERT TO anon
  WITH CHECK (student_id IS NULL);

DROP POLICY IF EXISTS payment_orders_student_insert ON payment_orders;
DROP POLICY IF EXISTS payment_orders_student_insert ON payment_orders;
CREATE POLICY payment_orders_student_insert ON payment_orders FOR INSERT TO authenticated
  WITH CHECK (
    public.get_user_role() = 'student'
    AND (
      student_id IS NULL
      OR student_id = (SELECT id FROM students WHERE auth_id = auth.uid())
    )
  );

DROP POLICY IF EXISTS payment_orders_student_update ON payment_orders;
DROP POLICY IF EXISTS payment_orders_student_update ON payment_orders;
CREATE POLICY payment_orders_student_update ON payment_orders FOR UPDATE TO authenticated
  USING (
    public.get_user_role() = 'student'
    AND student_id = (SELECT id FROM students WHERE auth_id = auth.uid())
  );


-- Enquiries from the public contact form.
-- Anon visitors may submit (app-side rate limited); admins read/update via RLS.

CREATE TABLE IF NOT EXISTS enquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT,
  message TEXT NOT NULL,
  source TEXT DEFAULT 'contact_form',
  status TEXT DEFAULT 'new',
  created_at TIMESTAMPTZ DEFAULT now()
);

COMMENT ON TABLE enquiries IS 'Public contact-form enquiries, managed by admins';
COMMENT ON COLUMN enquiries.status IS 'new | contacted | closed';

ALTER TABLE enquiries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS enquiries_anon_insert ON enquiries;
CREATE POLICY enquiries_anon_insert ON enquiries
  FOR INSERT TO anon
  WITH CHECK (true);

DROP POLICY IF EXISTS enquiries_admin_all ON enquiries;
CREATE POLICY enquiries_admin_all ON enquiries
  FOR ALL TO authenticated
  USING (get_user_role() = 'admin')
  WITH CHECK (get_user_role() = 'admin');

-- Helpers: admin contact list + dashboard pending feed.
CREATE INDEX IF NOT EXISTS idx_enquiries_status_created ON enquiries (status, created_at DESC);


-- WhatsApp broadcast queue.
-- sendBroadcast enqueues rows instead of sending synchronously; the Vercel
-- cron (/api/cron/broadcast, every 5 min) drains with retries (max 3 attempts).
-- Fee reminders (/api/cron/fee-reminders) reuse the same queue.

CREATE TABLE IF NOT EXISTS broadcast_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_phone TEXT NOT NULL,
  template_name TEXT NOT NULL,
  variables JSONB DEFAULT '{}',
  status TEXT DEFAULT 'pending',
  attempts INT DEFAULT 0,
  last_error TEXT,
  log_id UUID REFERENCES broadcast_logs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

COMMENT ON TABLE broadcast_queue IS 'Outbound WhatsApp messages waiting to be sent by the cron drain';
COMMENT ON COLUMN broadcast_queue.status IS 'pending | sent | failed';
COMMENT ON COLUMN broadcast_queue.attempts IS 'Send attempts, up to 3, before the drain marks the row failed';

DROP TRIGGER IF EXISTS update_broadcast_queue_updated_at ON broadcast_queue;
CREATE TRIGGER update_broadcast_queue_updated_at BEFORE UPDATE ON broadcast_queue
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE broadcast_queue ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS broadcast_queue_admin_all ON broadcast_queue;
CREATE POLICY broadcast_queue_admin_all ON broadcast_queue
  FOR ALL TO authenticated
  USING (get_user_role() = 'admin')
  WITH CHECK (get_user_role() = 'admin');

CREATE INDEX IF NOT EXISTS idx_broadcast_queue_status_created ON broadcast_queue (status, created_at);


-- 0015_integrity.sql
-- Phase 0–4 schema: payment integrity, family-safe RLS, fee months,
-- enrollment trigger, attendance-per-batch, waitlist, leave, events,
-- notice reads, bilingual broadcasts, GST receipts, UPI pending status.

-- ══ Payment orders: never let a student PATCH amount/status ══
DROP POLICY IF EXISTS payment_orders_student_update ON payment_orders;
DROP POLICY IF EXISTS payment_orders_student_insert ON payment_orders;
DROP POLICY IF EXISTS payment_orders_student_insert ON payment_orders;
CREATE POLICY payment_orders_student_insert ON payment_orders FOR INSERT TO authenticated
  WITH CHECK (
    public.get_user_role() = 'student'
    AND (
      student_id IS NULL
      OR student_id IN (SELECT id FROM students WHERE auth_id = auth.uid())
    )
  );

ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS plan TEXT DEFAULT 'monthly';
ALTER TABLE payment_orders DROP CONSTRAINT IF EXISTS payment_orders_plan_check;
ALTER TABLE payment_orders ADD CONSTRAINT payment_orders_plan_check
  CHECK (plan IS NULL OR plan IN ('monthly', 'quarterly'));

-- ══ Unique Razorpay payment ids (NULLs remain allowed) ══
CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_razorpay_payment_id_key
  ON fee_payments (razorpay_payment_id)
  WHERE razorpay_payment_id IS NOT NULL;

-- ══ Fee coverage + GST receipt + confirmation status ══
ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS receipt_number TEXT;
ALTER TABLE fee_payments ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'confirmed';
ALTER TABLE fee_payments DROP CONSTRAINT IF EXISTS fee_payments_status_check;
ALTER TABLE fee_payments ADD CONSTRAINT fee_payments_status_check
  CHECK (status IN ('pending', 'confirmed', 'rejected'));

CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_receipt_number_key
  ON fee_payments (receipt_number)
  WHERE receipt_number IS NOT NULL;

-- Deduplicate same-month coverage before unique index
DELETE FROM fee_payments a
USING fee_payments b
WHERE a.student_id IS NOT NULL
  AND a.for_month IS NOT NULL
  AND a.student_id = b.student_id
  AND a.for_month = b.for_month
  AND a.id > b.id;

CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_student_month_unique
  ON fee_payments (student_id, for_month)
  WHERE student_id IS NOT NULL AND for_month IS NOT NULL
    AND COALESCE(status, 'confirmed') = 'confirmed';

CREATE SEQUENCE IF NOT EXISTS receipt_seq START 1;

CREATE OR REPLACE FUNCTION assign_receipt_number()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.receipt_number IS NULL AND COALESCE(NEW.status, 'confirmed') = 'confirmed' THEN
    NEW.receipt_number := 'RHY-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('receipt_seq')::text, 5, '0');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_receipt_number ON fee_payments;
CREATE TRIGGER set_receipt_number
  BEFORE INSERT OR UPDATE OF status ON fee_payments
  FOR EACH ROW EXECUTE FUNCTION assign_receipt_number();

-- Backfill receipt numbers for existing confirmed rows
UPDATE fee_payments
SET receipt_number = 'RHY-' || to_char(COALESCE(paid_at, now()), 'YYYY') || '-' || lpad(nextval('receipt_seq')::text, 5, '0')
WHERE receipt_number IS NULL AND COALESCE(status, 'confirmed') = 'confirmed';

-- ══ Attendance: one mark per student per batch per day ══
ALTER TABLE attendance DROP CONSTRAINT IF EXISTS attendance_student_id_date_key;
DROP INDEX IF EXISTS attendance_student_id_date_key;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_student_batch_date_key
  ON attendance (student_id, batch_id, date);

-- ══ Instructor auth_id unique ══
CREATE UNIQUE INDEX IF NOT EXISTS instructors_auth_id_unique
  ON instructors (auth_id)
  WHERE auth_id IS NOT NULL;

-- ══ Enrolled count from live student rows ══
CREATE OR REPLACE FUNCTION refresh_batch_enrolled_count(p_batch_id UUID)
RETURNS VOID AS $$
DECLARE
  v_count INT;
  v_capacity INT;
BEGIN
  IF p_batch_id IS NULL THEN RETURN; END IF;
  SELECT COUNT(*) INTO v_count
    FROM students WHERE batch_id = p_batch_id AND status = 'active';
  SELECT capacity INTO v_capacity FROM batches WHERE id = p_batch_id;
  UPDATE batches SET
    enrolled_count = v_count,
    status = CASE
      WHEN status = 'paused' THEN 'paused'::batch_status
      WHEN v_capacity > 0 AND v_count >= v_capacity THEN 'full'::batch_status
      ELSE 'active'::batch_status
    END
  WHERE id = p_batch_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION students_enrollment_sync()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM refresh_batch_enrolled_count(OLD.batch_id);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.batch_id IS DISTINCT FROM NEW.batch_id OR OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM refresh_batch_enrolled_count(OLD.batch_id);
      PERFORM refresh_batch_enrolled_count(NEW.batch_id);
    END IF;
    RETURN NEW;
  ELSE
    PERFORM refresh_batch_enrolled_count(NEW.batch_id);
    RETURN NEW;
  END IF;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS students_enrollment_sync ON students;
CREATE TRIGGER students_enrollment_sync
  AFTER INSERT OR UPDATE OF batch_id, status OR DELETE ON students
  FOR EACH ROW EXECUTE FUNCTION students_enrollment_sync();

UPDATE batches b SET enrolled_count = (
  SELECT COUNT(*) FROM students s WHERE s.batch_id = b.id AND s.status = 'active'
);

-- Capacity-check RPCs (count is maintained by the trigger — do not increment here)
CREATE OR REPLACE FUNCTION public.increment_batch_enrollment(p_batch_id UUID)
RETURNS BOOLEAN AS $$
DECLARE
  v_batch RECORD;
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'admin'
     AND public.get_user_role() IS DISTINCT FROM 'instructor'
     AND auth.uid() IS NOT NULL
     AND public.get_user_role() IS DISTINCT FROM 'student' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_batch FROM batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found'; END IF;
  IF v_batch.capacity > 0 AND COALESCE(v_batch.enrolled_count, 0) >= v_batch.capacity THEN
    RAISE EXCEPTION 'Batch is full';
  END IF;
  PERFORM refresh_batch_enrolled_count(p_batch_id);
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.decrement_batch_enrollment(p_batch_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'admin'
     AND public.get_user_role() IS DISTINCT FROM 'instructor'
     AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  PERFORM refresh_batch_enrolled_count(p_batch_id);
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- True consecutive-absence streak
CREATE OR REPLACE FUNCTION public.check_consecutive_absences(p_student_id UUID, p_threshold INT)
RETURNS BOOLEAN AS $$
DECLARE
  v_streak INT := 0;
  v_row RECORD;
BEGIN
  IF public.get_user_role() NOT IN ('admin', 'instructor', 'student') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  IF public.get_user_role() = 'student' THEN
    IF NOT EXISTS (
      SELECT 1 FROM students WHERE id = p_student_id AND auth_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;
  END IF;

  FOR v_row IN
    SELECT status FROM attendance
    WHERE student_id = p_student_id
    ORDER BY date DESC
    LIMIT GREATEST(p_threshold, 1)
  LOOP
    IF v_row.status = 'absent' THEN
      v_streak := v_streak + 1;
    ELSE
      EXIT;
    END IF;
  END LOOP;
  RETURN v_streak >= p_threshold;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Instructor write on kuchipudi progress for their batch students
DROP POLICY IF EXISTS kuchipudi_progress_instructor_write ON kuchipudi_progress;
CREATE POLICY kuchipudi_progress_instructor_write ON kuchipudi_progress
  FOR ALL USING (
    public.get_user_role() = 'instructor' AND student_id IN (
      SELECT s.id FROM students s
      JOIN batches b ON b.id = s.batch_id
      JOIN instructors i ON i.id = b.instructor_id
      WHERE i.auth_id = auth.uid()
    )
  );

-- ══ Bilingual broadcasts ══
ALTER TABLE broadcast_logs ADD COLUMN IF NOT EXISTS message_te TEXT;
ALTER TABLE broadcast_logs ADD COLUMN IF NOT EXISTS message_hi TEXT;

-- ══ Notice reads (unread badges) ══
CREATE TABLE IF NOT EXISTS notice_reads (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  log_id UUID NOT NULL REFERENCES broadcast_logs(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (user_id, log_id)
);
ALTER TABLE notice_reads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS notice_reads_own ON notice_reads;
DROP POLICY IF EXISTS notice_reads_own ON notice_reads;
CREATE POLICY notice_reads_own ON notice_reads FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS notice_reads_admin ON notice_reads;
DROP POLICY IF EXISTS notice_reads_admin ON notice_reads;
CREATE POLICY notice_reads_admin ON notice_reads FOR ALL
  USING (public.get_user_role() = 'admin');

-- ══ Waitlist ══
CREATE TABLE IF NOT EXISTS batch_waitlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  student_id UUID REFERENCES students(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (batch_id, phone)
);
ALTER TABLE batch_waitlist ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS waitlist_admin_all ON batch_waitlist;
DROP POLICY IF EXISTS waitlist_admin_all ON batch_waitlist;
CREATE POLICY waitlist_admin_all ON batch_waitlist FOR ALL
  USING (public.get_user_role() = 'admin');
DROP POLICY IF EXISTS waitlist_student_insert ON batch_waitlist;
DROP POLICY IF EXISTS waitlist_student_insert ON batch_waitlist;
CREATE POLICY waitlist_student_insert ON batch_waitlist FOR INSERT TO authenticated
  WITH CHECK (
    student_id IN (SELECT id FROM students WHERE auth_id = auth.uid())
  );
DROP POLICY IF EXISTS waitlist_student_read ON batch_waitlist;
DROP POLICY IF EXISTS waitlist_student_read ON batch_waitlist;
CREATE POLICY waitlist_student_read ON batch_waitlist FOR SELECT TO authenticated
  USING (student_id IN (SELECT id FROM students WHERE auth_id = auth.uid())
         OR public.get_user_role() = 'admin');

-- ══ Leave / makeup requests ══
CREATE TABLE IF NOT EXISTS leave_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
  date DATE NOT NULL,
  kind TEXT NOT NULL DEFAULT 'leave' CHECK (kind IN ('leave', 'makeup')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
DROP TRIGGER IF EXISTS update_leave_requests_updated_at ON leave_requests;
CREATE TRIGGER update_leave_requests_updated_at
  BEFORE UPDATE ON leave_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE leave_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS leave_requests_own ON leave_requests;
DROP POLICY IF EXISTS leave_requests_own ON leave_requests;
CREATE POLICY leave_requests_own ON leave_requests FOR ALL
  USING (student_id IN (SELECT id FROM students WHERE auth_id = auth.uid()))
  WITH CHECK (student_id IN (SELECT id FROM students WHERE auth_id = auth.uid()));
DROP POLICY IF EXISTS leave_requests_admin ON leave_requests;
DROP POLICY IF EXISTS leave_requests_admin ON leave_requests;
CREATE POLICY leave_requests_admin ON leave_requests FOR ALL
  USING (public.get_user_role() = 'admin');
DROP POLICY IF EXISTS leave_requests_instructor ON leave_requests;
DROP POLICY IF EXISTS leave_requests_instructor ON leave_requests;
CREATE POLICY leave_requests_instructor ON leave_requests FOR ALL
  USING (
    public.get_user_role() = 'instructor' AND batch_id IN (
      SELECT id FROM batches WHERE instructor_id IN (
        SELECT id FROM instructors WHERE auth_id = auth.uid()
      )
    )
  );

-- ══ Annual-day / events + RSVP ══
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  venue TEXT,
  description TEXT,
  is_published BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS event_rsvps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  guests INT DEFAULT 1,
  created_at TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_rsvps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS events_read_published ON events;
DROP POLICY IF EXISTS events_read_published ON events;
CREATE POLICY events_read_published ON events FOR SELECT
  USING (is_published = true OR public.get_user_role() = 'admin');
DROP POLICY IF EXISTS events_admin_all ON events;
DROP POLICY IF EXISTS events_admin_all ON events;
CREATE POLICY events_admin_all ON events FOR ALL
  USING (public.get_user_role() = 'admin');
DROP POLICY IF EXISTS event_rsvps_insert_anon ON event_rsvps;
DROP POLICY IF EXISTS event_rsvps_insert_anon ON event_rsvps;
CREATE POLICY event_rsvps_insert_anon ON event_rsvps FOR INSERT
  WITH CHECK (true);
DROP POLICY IF EXISTS event_rsvps_admin_all ON event_rsvps;
DROP POLICY IF EXISTS event_rsvps_admin_all ON event_rsvps;
CREATE POLICY event_rsvps_admin_all ON event_rsvps FOR ALL
  USING (public.get_user_role() = 'admin');

INSERT INTO events (title, slug, starts_at, venue, description, is_published)
VALUES (
  'Rhythmzz Annual Day',
  'annual-day',
  '2026-12-20 18:00:00+05:30',
  'Rhythmzz Academy, Neredmet X Road, Secunderabad',
  'Our yearly stage showcase — kids, adults, fitness, and Kuchipudi. RSVP so we can save seats for your family.',
  true
)
ON CONFLICT (slug) DO NOTHING;

-- Grants for new tables (0011 ran before these existed)
GRANT ALL ON TABLE public.notice_reads TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.batch_waitlist TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.leave_requests TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.events TO anon, authenticated, service_role;
GRANT ALL ON TABLE public.event_rsvps TO anon, authenticated, service_role;


-- 0016_admin_attendance.sql
-- Only academy admin may write attendance. Instructors keep read access
-- on their own batches so they can see the roster. Students keep SELECT
-- on their own marks. Students cannot self-approve leave requests.

-- Attendance: drop instructor write, keep instructor SELECT
DROP POLICY IF EXISTS attendance_instructor_read_write ON attendance;
DROP POLICY IF EXISTS attendance_instructor_read ON attendance;
DROP POLICY IF EXISTS attendance_instructor_read ON attendance;
CREATE POLICY attendance_instructor_read ON attendance FOR SELECT USING (
    public.get_user_role() = 'instructor' AND batch_id IN (
        SELECT id FROM batches WHERE instructor_id = (
            SELECT id FROM instructors WHERE auth_id = (SELECT auth.uid())
        )
    )
);

-- Leave: students may read and insert pending rows, not change status
DROP POLICY IF EXISTS leave_requests_own ON leave_requests;
DROP POLICY IF EXISTS leave_requests_own_select ON leave_requests;
DROP POLICY IF EXISTS leave_requests_own_insert ON leave_requests;
DROP POLICY IF EXISTS leave_requests_own_select ON leave_requests;
CREATE POLICY leave_requests_own_select ON leave_requests FOR SELECT
  USING (student_id IN (SELECT id FROM students WHERE auth_id = auth.uid()));
DROP POLICY IF EXISTS leave_requests_own_insert ON leave_requests;
CREATE POLICY leave_requests_own_insert ON leave_requests FOR INSERT
  WITH CHECK (
    student_id IN (SELECT id FROM students WHERE auth_id = auth.uid())
    AND status = 'pending'
  );

-- Leave: instructors may read and review (update) their own batches only
DROP POLICY IF EXISTS leave_requests_instructor ON leave_requests;
DROP POLICY IF EXISTS leave_requests_instructor_select ON leave_requests;
DROP POLICY IF EXISTS leave_requests_instructor_update ON leave_requests;
DROP POLICY IF EXISTS leave_requests_instructor_select ON leave_requests;
CREATE POLICY leave_requests_instructor_select ON leave_requests FOR SELECT
  USING (
    public.get_user_role() = 'instructor' AND batch_id IN (
      SELECT id FROM batches WHERE instructor_id IN (
        SELECT id FROM instructors WHERE auth_id = auth.uid()
      )
    )
  );
DROP POLICY IF EXISTS leave_requests_instructor_update ON leave_requests;
CREATE POLICY leave_requests_instructor_update ON leave_requests FOR UPDATE
  USING (
    public.get_user_role() = 'instructor' AND batch_id IN (
      SELECT id FROM batches WHERE instructor_id IN (
        SELECT id FROM instructors WHERE auth_id = auth.uid()
      )
    )
  );


-- Homepage reels (max 6 portrait MP4s) + storage bucket + durable rate-limit hits

CREATE TABLE IF NOT EXISTS homepage_reels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  video_url TEXT NOT NULL,
  storage_path TEXT,
  href TEXT NOT NULL DEFAULT 'https://www.instagram.com/rhythmzzdance.live',
  sort_order INT NOT NULL DEFAULT 0,
  is_visible BOOLEAN DEFAULT true,
  width INT,
  height INT,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE homepage_reels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS homepage_reels_public_read ON homepage_reels;
DROP POLICY IF EXISTS homepage_reels_public_read ON homepage_reels;
CREATE POLICY homepage_reels_public_read ON homepage_reels FOR SELECT
  USING (is_visible = true OR public.get_user_role() = 'admin');

DROP POLICY IF EXISTS homepage_reels_admin_all ON homepage_reels;
DROP POLICY IF EXISTS homepage_reels_admin_all ON homepage_reels;
CREATE POLICY homepage_reels_admin_all ON homepage_reels FOR ALL
  USING (public.get_user_role() = 'admin');

GRANT ALL ON TABLE public.homepage_reels TO anon, authenticated, service_role;

-- Portrait reel videos — admin uploads via service role (20 MB cap)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('reels', 'reels', true, 20971520, ARRAY['video/mp4'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS reels_storage_public_read ON storage.objects;
DROP POLICY IF EXISTS reels_storage_public_read ON storage.objects;
CREATE POLICY reels_storage_public_read ON storage.objects FOR SELECT
  USING (bucket_id = 'reels');

-- Durable rate-limit fallback (service role only — no public policies)
CREATE TABLE IF NOT EXISTS rate_limit_hits (
  id BIGSERIAL PRIMARY KEY,
  bucket_key TEXT NOT NULL,
  hit_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rate_limit_hits_key_time ON rate_limit_hits (bucket_key, hit_at DESC);

ALTER TABLE rate_limit_hits ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE public.rate_limit_hits TO service_role;
GRANT USAGE, SELECT ON SEQUENCE rate_limit_hits_id_seq TO service_role;


-- Students request a batch change after initial enrolment; admin approves.

CREATE TABLE IF NOT EXISTS batch_switch_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  current_batch_id UUID REFERENCES batches(id) ON DELETE SET NULL,
  requested_batch_id UUID NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  admin_note TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_batch_switch_one_pending
  ON batch_switch_requests (student_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_batch_switch_status_created
  ON batch_switch_requests (status, created_at DESC);

ALTER TABLE batch_switch_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS batch_switch_student_insert ON batch_switch_requests;
CREATE POLICY batch_switch_student_insert ON batch_switch_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id IN (SELECT id FROM students WHERE auth_id = auth.uid())
  );

DROP POLICY IF EXISTS batch_switch_student_read ON batch_switch_requests;
CREATE POLICY batch_switch_student_read ON batch_switch_requests
  FOR SELECT TO authenticated
  USING (
    student_id IN (SELECT id FROM students WHERE auth_id = auth.uid())
    OR public.get_user_role() = 'admin'
  );

DROP POLICY IF EXISTS batch_switch_admin_all ON batch_switch_requests;
CREATE POLICY batch_switch_admin_all ON batch_switch_requests
  FOR ALL TO authenticated
  USING (public.get_user_role() = 'admin')
  WITH CHECK (public.get_user_role() = 'admin');

GRANT ALL ON TABLE public.batch_switch_requests TO anon, authenticated, service_role;


-- Migration: 0019_gear_products.sql
-- Create table for Rhythmzz Academy Gear (10-product curated merchandise catalog)

CREATE TABLE IF NOT EXISTS public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('all', 'teen', 'women', 'men', 'accessories')),
  tag TEXT DEFAULT 'GEAR',
  price INTEGER NOT NULL CHECK (price >= 0),
  sizes TEXT[] NOT NULL DEFAULT '{"S", "M", "L", "XL"}',
  image_url TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_active_products" ON public.products;
DROP POLICY IF EXISTS "admin_manage_products" ON public.products;

-- Public can view active products
CREATE POLICY "public_read_active_products" ON public.products
  FOR SELECT
  USING (is_active = true OR (auth.jwt() ->> 'role') = 'authenticated');

-- Instructors / Admins can manage products
CREATE POLICY "admin_manage_products" ON public.products
  FOR ALL
  TO authenticated
  USING (
    public.get_user_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid()
      AND users.role = 'admin'
    )
    OR (auth.jwt() ->> 'role') = 'service_role'
  )
  WITH CHECK (
    public.get_user_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM public.users
      WHERE users.id = auth.uid()
      AND users.role = 'admin'
    )
    OR (auth.jwt() ->> 'role') = 'service_role'
  );

-- Index for public storefront queries
CREATE INDEX IF NOT EXISTS idx_products_category ON public.products (category, is_active, sort_order);

-- Seed initial 10 launch products
INSERT INTO public.products (name, slug, category, tag, price, sizes, image_url, description, is_active, sort_order)
VALUES
  (
    'Rhythmzz Dance Tee',
    'teen-dance-tee',
    'teen',
    'TEEN',
    599,
    ARRAY['XS', 'S', 'M', 'L'],
    '/gear/dance-tee.webp',
    'Signature lightweight, moisture-wicking studio tee with subtle Rhythmzz crest on the chest.',
    true,
    1
  ),
  (
    'Studio Dance Shorts',
    'teen-dance-shorts',
    'teen',
    'TEEN',
    549,
    ARRAY['XS', 'S', 'M', 'L'],
    '/gear/dance-shorts.webp',
    'Ultra-stretch performance shorts built for high-kicks, floor work, and energetic rehearsals.',
    true,
    2
  ),
  (
    'Pro Studio Sports Bra',
    'women-sports-bra',
    'women',
    'WOMEN',
    699,
    ARRAY['XS', 'S', 'M', 'L', 'XL'],
    '/gear/sports-bra.webp',
    'Medium-impact compression bra with reinforced cross-back straps and breathable mesh panel.',
    true,
    3
  ),
  (
    'Rhythmzz Warm-Up Jacket',
    'women-dance-jacket',
    'women',
    'WOMEN',
    1299,
    ARRAY['S', 'M', 'L', 'XL'],
    '/gear/dance-jacket.webp',
    'Raglan-sleeve zipped track jacket with high collar and brushed fleece lining for pre-class warmups.',
    true,
    4
  ),
  (
    'Active Movement Shorts',
    'women-active-shorts',
    'women',
    'WOMEN',
    649,
    ARRAY['XS', 'S', 'M', 'L'],
    '/gear/active-shorts.webp',
    'High-waisted compression shorts with anti-ride silicone hem and hidden locker key pocket.',
    true,
    5
  ),
  (
    'Academy Track Tee',
    'men-track-tee',
    'men',
    'MEN',
    649,
    ARRAY['S', 'M', 'L', 'XL', 'XXL'],
    '/gear/track-tee.webp',
    'Athletic-cut breathable jersey tee with drop-tail hem and reflective Rhythmzz typography.',
    true,
    6
  ),
  (
    'Pro Studio Track Pants',
    'men-track-pants',
    'men',
    'MEN',
    899,
    ARRAY['S', 'M', 'L', 'XL', 'XXL'],
    '/gear/track-pants.webp',
    'Tapered rehearsal track pants with ankle zips, deep zippered side pockets, and drawstring waistband.',
    true,
    7
  ),
  (
    'Rhythmzz Core Hoodie',
    'men-studio-hoodie',
    'men',
    'MEN',
    1499,
    ARRAY['S', 'M', 'L', 'XL'],
    '/gear/studio-hoodie.webp',
    'Heavyweight 380 GSM organic cotton fleece pullover hoodie with kangaroo pouch and ribbed cuffs.',
    true,
    8
  ),
  (
    'Studio Snapback Cap',
    'unisex-studio-cap',
    'accessories',
    'UNISEX',
    499,
    ARRAY['FREE SIZE'],
    '/gear/studio-cap.webp',
    'Structured 6-panel cotton twill snapback cap featuring 3D embroidered Rhythmzz emblem.',
    true,
    9
  ),
  (
    'Canvas Duffle Studio Bag',
    'unisex-duffle-bag',
    'accessories',
    'UNISEX',
    799,
    ARRAY['STANDARD'],
    '/gear/duffle-bag.webp',
    'Spacious 35L water-repellent canvas gym and dance duffle with dedicated shoe tunnel and shoulder strap.',
    true,
    10
  )
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  tag = EXCLUDED.tag,
  price = EXCLUDED.price,
  sizes = EXCLUDED.sizes,
  image_url = EXCLUDED.image_url,
  description = EXCLUDED.description,
  is_active = EXCLUDED.is_active,
  sort_order = EXCLUDED.sort_order;

-- ════════════════════════════════════════════════════════════════
-- 0020_supabase_keepalive.sql
-- ════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS public.supabase_keepalive (
  id INT PRIMARY KEY DEFAULT 1,
  last_ping_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  ping_count BIGINT NOT NULL DEFAULT 1,
  source TEXT DEFAULT 'automated'
);

INSERT INTO public.supabase_keepalive (id, last_ping_at, ping_count, source)
VALUES (1, timezone('utc'::text, now()), 1, 'initial_setup')
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.touch_supabase_keepalive(p_source TEXT DEFAULT 'cron')
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now TIMESTAMPTZ := timezone('utc'::text, now());
BEGIN
  INSERT INTO public.supabase_keepalive (id, last_ping_at, ping_count, source)
  VALUES (1, v_now, 1, p_source)
  ON CONFLICT (id) DO UPDATE
  SET
    last_ping_at = EXCLUDED.last_ping_at,
    ping_count = public.supabase_keepalive.ping_count + 1,
    source = EXCLUDED.source;

  RETURN v_now;
END;
$$;

ALTER TABLE public.supabase_keepalive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view keepalive status" ON public.supabase_keepalive;
CREATE POLICY "Public can view keepalive status"
  ON public.supabase_keepalive
  FOR SELECT
  TO public
  USING (true);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_extension WHERE extname = 'pg_cron'
  ) THEN
    BEGIN
      PERFORM cron.unschedule('daily-supabase-keepalive');
    EXCEPTION WHEN OTHERS THEN
    END;

    PERFORM cron.schedule(
      'daily-supabase-keepalive',
      '0 0 * * *',
      'SELECT public.touch_supabase_keepalive(''pg_cron'');'
    );
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron schedule skipped: %', SQLERRM;
END $$;

-- ════════════════════════════════════════════════════════════════
-- 0021_atomic_batch_switch.sql
-- ════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.resolve_batch_switch_request_atomic(
  p_request_id UUID,
  p_decision TEXT,
  p_admin_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_req RECORD;
  v_target_batch RECORD;
  v_student RECORD;
  v_target_prog RECORD;
  v_live_enrolled INT;
  v_old_fee INT := 0;
  v_new_fee INT := 0;
  v_fee_diff INT := 0;
  v_audit_note TEXT;
  v_final_note TEXT;
BEGIN
  IF p_decision NOT IN ('approved', 'declined') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid decision. Must be approved or declined.');
  END IF;

  SELECT * INTO v_req
  FROM public.batch_switch_requests
  WHERE id = p_request_id AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Request not found or already resolved.');
  END IF;

  v_final_note := p_admin_note;

  IF p_decision = 'approved' THEN
    SELECT id, programme_id, status, capacity, enrolled_count
    INTO v_target_batch
    FROM public.batches
    WHERE id = v_req.requested_batch_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Target batch not found.');
    END IF;

    SELECT COUNT(*) INTO v_live_enrolled
    FROM public.students
    WHERE batch_id = v_target_batch.id AND status = 'active';

    IF v_target_batch.capacity > 0 AND v_live_enrolled >= v_target_batch.capacity THEN
      RETURN jsonb_build_object('success', false, 'error', 'Target batch is already at full capacity. Decline or choose another batch.');
    END IF;

    SELECT s.programme_id, p.name AS prog_name, p.fees_monthly
    INTO v_student
    FROM public.students s
    LEFT JOIN public.programmes p ON p.id = s.programme_id
    WHERE s.id = v_req.student_id;

    SELECT name AS prog_name, fees_monthly
    INTO v_target_prog
    FROM public.programmes
    WHERE id = v_target_batch.programme_id;

    v_old_fee := COALESCE(v_student.fees_monthly, 0);
    v_new_fee := COALESCE(v_target_prog.fees_monthly, 0);

    IF v_new_fee > v_old_fee AND v_old_fee > 0 THEN
      v_fee_diff := v_new_fee - v_old_fee;
      v_audit_note := '[Programme Upgrade: ' || COALESCE(v_student.prog_name, 'Old Track') || ' (₹' || v_old_fee || ') → ' || COALESCE(v_target_prog.prog_name, 'New Track') || ' (₹' || v_new_fee || '). Fee difference of ₹' || v_fee_diff || '/mo applicable]';
      IF v_final_note IS NOT NULL AND trim(v_final_note) <> '' THEN
        v_final_note := trim(v_final_note) || ' · ' || v_audit_note;
      ELSE
        v_final_note := v_audit_note;
      END IF;
    END IF;

    UPDATE public.students
    SET batch_id = v_target_batch.id,
        programme_id = v_target_batch.programme_id,
        status = 'active'
    WHERE id = v_req.student_id;

    IF v_req.current_batch_id IS NOT NULL THEN
      WITH old_count AS (
        SELECT COUNT(*) AS cnt
        FROM public.students
        WHERE batch_id = v_req.current_batch_id AND status = 'active'
      )
      UPDATE public.batches b
      SET enrolled_count = old_count.cnt,
          status = CASE
            WHEN b.capacity > 0 AND old_count.cnt >= b.capacity THEN 'full'::public.batch_status
            WHEN b.status = 'full'::public.batch_status THEN 'active'::public.batch_status
            ELSE b.status
          END
      FROM old_count
      WHERE b.id = v_req.current_batch_id;
    END IF;

    WITH new_count AS (
      SELECT COUNT(*) AS cnt
      FROM public.students
      WHERE batch_id = v_target_batch.id AND status = 'active'
    )
    UPDATE public.batches b
    SET enrolled_count = new_count.cnt,
        status = CASE
          WHEN b.capacity > 0 AND new_count.cnt >= b.capacity THEN 'full'::public.batch_status
          WHEN b.status = 'full'::public.batch_status THEN 'active'::public.batch_status
          ELSE b.status
        END
    FROM new_count
    WHERE b.id = v_target_batch.id;

  END IF;

  UPDATE public.batch_switch_requests
  SET status = p_decision,
      admin_note = v_final_note,
      resolved_at = timezone('utc'::text, now())
  WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'success', true,
    'decision', p_decision,
    'admin_note', v_final_note
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_batch_switch_request_atomic(UUID, TEXT, TEXT) TO authenticated, service_role;



-- 0024 Consolidated fixes: partial fee payments, expanded plan constraint & terms tracking
DROP INDEX IF EXISTS fee_payments_student_month_unique;
CREATE UNIQUE INDEX IF NOT EXISTS fee_payments_order_month_unique
  ON fee_payments (payment_order_id, for_month)
  WHERE payment_order_id IS NOT NULL AND for_month IS NOT NULL;

ALTER TABLE payment_orders DROP CONSTRAINT IF EXISTS payment_orders_plan_check;
ALTER TABLE payment_orders
  ADD CONSTRAINT payment_orders_plan_check CHECK (
    plan IS NULL OR plan IN (
      'monthly', 'quarterly', 'half-yearly', 'annual', 'drop-in',
      'all-access', 'sibling', 'zumba', 'yoga', 'custom', 'studio_rental'
    )
  );

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT;

ALTER TABLE instructors
  ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS terms_version TEXT;
