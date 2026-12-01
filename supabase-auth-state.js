// Persistent Baileys Auth State backed by Supabase `preferences` table
import { initAuthCreds, BufferJSON } from '@whiskeysockets/baileys';

const PREF_KEY = 'wa_baileys_auth_state';

export async function hasSupabaseAuthCreds(supabase, userId) {
  try {
    const { data } = await supabase
      .from('preferences')
      .select('value')
      .eq('user_id', userId)
      .eq('key', PREF_KEY)
      .maybeSingle();
    const raw = data?.value?.creds;
    if (!raw) return false;
    const creds = JSON.parse(JSON.stringify(raw), BufferJSON.reviver);
    return Boolean(creds?.me?.id);
  } catch {
    return false;
  }
}

export async function clearSupabaseAuthState(supabase, userId) {
  await supabase
    .from('preferences')
    .delete()
    .eq('user_id', userId)
    .eq('key', PREF_KEY);
}

export async function useSupabaseAuthState(supabase, userId) {
  let stored = { creds: null, keys: {} };
  try {
    const { data } = await supabase
      .from('preferences')
      .select('value')
      .eq('user_id', userId)
      .eq('key', PREF_KEY)
      .maybeSingle();
    if (data?.value) {
      stored = JSON.parse(JSON.stringify(data.value), BufferJSON.reviver);
    }
  } catch (err) {
    console.warn('Failed to load Supabase WA auth state, starting fresh:', err.message);
  }

  const creds = stored.creds || initAuthCreds();
  const keysStore = stored.keys || {};

  let flushTimer = null;
  let writing = false;
  let dirty = false;

  async function persistNow() {
    if (writing) {
      dirty = true;
      return;
    }
    writing = true;
    try {
      const serialized = JSON.parse(JSON.stringify({ creds, keys: keysStore }, BufferJSON.replacer));
      await supabase
        .from('preferences')
        .upsert(
          { user_id: userId, key: PREF_KEY, value: serialized },
          { onConflict: 'user_id,key' }
        );
    } catch (err) {
      console.error('Failed to persist Supabase WA auth state:', err.message);
    } finally {
      writing = false;
      if (dirty) {
        dirty = false;
        persistNow();
      }
    }
  }

  function schedulePersist() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => {
      flushTimer = null;
      persistNow();
    }, 350);
  }

  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          const bucket = keysStore[type] || {};
          for (const id of ids) {
            if (bucket[id] !== undefined) {
              data[id] = bucket[id];
            }
          }
          return data;
        },
        set: async (data) => {
          for (const category of Object.keys(data)) {
            if (!keysStore[category]) keysStore[category] = {};
            for (const id of Object.keys(data[category])) {
              const value = data[category][id];
              if (value) {
                keysStore[category][id] = value;
              } else {
                delete keysStore[category][id];
              }
            }
          }
          schedulePersist();
        }
      }
    },
    saveCreds: async () => {
      await persistNow();
    }
  };
}
