// The service-role client in the GHL action tests: a second FakeSupabase next to the signed-in user's `fake`.
import { FakeSupabase } from "./fake-supabase";

export const adminFake = new FakeSupabase();
