
import { createClient } from
'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://dpeyzkwyqmmenygdxslh.supabase.co/rest/v1/';

const SUPABASE_KEY = 'sb_publishable_83yFriZrDQgORl9GowhhtQ_I9LaDORY';

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_KEY
);
