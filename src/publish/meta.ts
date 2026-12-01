import { mediaBase } from './oauthguard.ts';
import { reviveTunnel } from '../ops/tunnel.ts';
import { fitCaption } from '../seo/brief.ts';
import { randomBytes } from 'node:crypto';
import { stat, readFile } from 'node:fs/promises';
import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { StagedAdapter } from './direct.ts';
import { SecretStore } from './secrets.ts';

/**
 * Facebook Reels (Page) + Instagram Reels publishing through the Meta Graph API.
 * Flow per Meta docs (read 2026-10-25): Facebook = POST /{page}/video_reels start -> rupload.facebook.com/video-upload/{id} -> POST finish;
 * Instagram = POST /{ig}/media (REELS, video_url) -> poll status_code -> POST /{ig}/media_publish. Instagram needs a PUBLIC video URL
 * (Meta fetches it): this server hands out an unguessable, expiring link for exactly that one file. Without a public URL the documented
 * resumable upload is tried instead (Meta limits it to apps using Facebook Login for Business, so it may be refused: the error says so).
 * Like every other adapter, upload() only stages; the single real request sequence runs at publish(), after the owner's gates.
 * NEVER run against real Meta by the author (sandbox network policy); the tests use a local stand-in.
 */
const VER = 'v26.0';
const graph = () => process.env.GRAPH_API_BASE ?? `https://graph.facebook.com/${VER}`;
const rupload = () => process.env.META_RUPLOAD_BASE ?? 'https://rupload.facebook.com';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pollMs = () => Number(process.env.META_POLL_MS ?? 15_000);

async function call(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<{ status: number; j: any }> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 120_000) }); let j: any = null; try { j = await r.json(); } catch { /* empty */ }
  const code = j?.error?.code;
  if (r.status === 401 || code === 190 || code === 102) throw new Error('AUTH_META: access token rejected/expired — Publish → Facebook/Instagram → Connect again');
  if ([4, 17, 32, 613].includes(code) || r.status === 429) throw new Error('QUOTA_EXCEEDED: Meta rate limit (Reels: 30/day per Page, 100/day per IG account). This is NOT YouTube quota — it resets at midnight PT. No retry needed until then.');
  if (code === 10 || code === 200 || code === 283) throw new Error(`AUTH_META: permission missing (${String(j?.error?.message ?? '').slice(0, 100)}). Add pages_manage_posts / instagram_content_publish in your Meta app and login again`);
  return { status: r.status, j };
}
const form = (o: Record<string, string>) => new URLSearchParams(o);
const fail = (what: string, r: { status: number; j: any }) => new Error(`meta ${what} failed (${r.status}): ${String(r.j?.error?.message ?? JSON.stringify(r.j ?? {})).slice(0, 160)}`);

export const metaPerms = (secrets: SecretStore, which: 'facebook' | 'instagram'): string[] => { try { return secrets.read<{ perms?: string[] }>(which)?.perms ?? []; } catch { return []; } };
export const metaCanPublish = (secrets: SecretStore, platform: string): boolean =>
  platform === 'facebook_reels' ? metaPerms(secrets, 'facebook').includes('pages_manage_posts') : platform === 'instagram_reels' ? metaPerms(secrets, 'instagram').includes('instagram_content_publish') : false;

/**
 * Credentials for ONE chosen Page / Instagram account of the last Meta login (destination secret_ref = `meta-pages#<pageId>`).
 * null = this destination is not a meta-pages one or the login lacks the publish permission (the job then stays on the manual-post flow);
 * throws when the Page is no longer in the login (never fall back to a DIFFERENT Page: that would post to the wrong account).
 */
export function metaDestCred(secrets: SecretStore, secretRef: string, platform: string): Record<string, string> | null {
  const m = /^meta-pages#(.+)$/.exec(secretRef); if (!m) return null;
  const d = (() => { try { return secrets.read<{ pages?: { id: string; name?: string; access_token: string; ig_user_id: string | null; ut?: string }[]; user_token?: string; perms?: string[] }>('meta-pages'); } catch { return null; } })();
  const p = d?.pages?.find((x) => x.id === m[1]); if (!p) throw new Error(`AUTH_NOT_CONNECTED: Page ${m[1]} is not in the last Meta login — Connect Facebook/Instagram again`);
  const perms = d?.perms ?? [];
  if (platform === 'facebook_reels') return perms.includes('pages_manage_posts') ? { page_id: p.id, page_name: p.name ?? '', access_token: p.access_token } : null;
  if (platform === 'instagram_reels') { if (!p.ig_user_id) throw new Error(`AUTH_NOT_CONNECTED: Page ${p.name ?? p.id} has no Instagram professional account linked`); return perms.includes('instagram_content_publish') ? { ig_user_id: p.ig_user_id, page_token: p.access_token, access_token: p.ut ?? d?.user_token ?? p.access_token } : null; }
  return null;
}

/** One-time public link for one clip file (Instagram fetches video_url itself). 192-bit token, expires, served without login only for that file. */
export function publicClipLink(store: Store, file: string, base: string): string {
  const t = randomBytes(24).toString('hex'); store.exec(`DELETE FROM kv WHERE k LIKE 'pubfile:%' AND json_extract(v,'$.exp') < ?`, Date.now());
  store.exec(`INSERT INTO kv(k,v) VALUES(?,?)`, `pubfile:${t}`, JSON.stringify({ file, exp: Date.now() + 3 * 3600_000 }));
  return `${base.replace(/\/+$/, '')}/pub/${t}.mp4`;
}
export const isPublicBase = (b: string | undefined): b is string => !!b && /^https:\/\//.test(b) && !/\/\/(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(b);

type Staged = { file: string; title: string; description: string };
const caption = (s: Staged) => fitCaption(s.title, s.description, 2200);

export class FacebookReelsAdapter extends StagedAdapter {
  readonly name = 'facebook_reels';
  protected async send(s: Staged): Promise<string> {
    const { page_id: page, access_token: tok } = this.cred as { page_id?: string; access_token?: string }; if (!page || !tok) throw new Error('AUTH_NOT_CONNECTED: Facebook Page login missing');
    const size = (await stat(s.file)).size;
    const st = await call(`${graph()}/${page}/video_reels`, { method: 'POST', body: form({ upload_phase: 'start', access_token: tok }) });
    if (!st.j?.video_id) throw fail('start', st);
    const up = await call(String(st.j.upload_url || `${rupload()}/video-upload/${st.j.video_id}`), { method: 'POST', headers: { authorization: `OAuth ${tok}`, offset: '0', file_size: String(size) }, body: await readFile(s.file), timeoutMs: 600_000 });
    if (!up.j?.success) throw fail('upload', up);
    const fin = await call(`${graph()}/${page}/video_reels`, { method: 'POST', body: form({ upload_phase: 'finish', video_id: String(st.j.video_id), video_state: 'PUBLISHED', description: caption(s), title: s.title.slice(0, 100), access_token: tok }) });
    if (!fin.j?.success) throw fail('finish', fin);
    return `facebook:${st.j.video_id}`;
  }
}

export class InstagramReelsAdapter extends StagedAdapter {
  readonly name = 'instagram_reels';
  protected async send(s: Staged): Promise<string> {
    const { ig_user_id: ig, page_token, access_token } = this.cred as { ig_user_id?: string; page_token?: string; access_token?: string }; const tok = page_token ?? access_token; if (!ig || !tok) throw new Error('AUTH_NOT_CONNECTED: Instagram login missing');
    let base = mediaBase(); if (!isPublicBase(base)) base = (await reviveTunnel()) ?? base; const viaUrl = isPublicBase(base) || process.env.META_ALLOW_HTTP_URL === '1'; // an https tunnel the server opened itself counts as a public base
    const NEED = 'Set PUBLIC_URL=https://your-server in .env, or start a tunnel (YT_CLIPS_TUNNEL=1 or npm run cli -- tunnel): Instagram resumable upload only works for some Meta app types.';
    const body: Record<string, string> = { media_type: 'REELS', caption: caption(s), access_token: tok };
    if (viaUrl) body.video_url = publicClipLink(this.store, s.file, base!); else body.upload_type = 'resumable'; // no public link: try Meta's resumable upload first; if Meta refuses it, the job is BLOCKED (not FAILED) until a public URL exists
    const c = await call(`${graph()}/${ig}/media`, { method: 'POST', body: form(body) }); const id = c.j?.id;
    if (!id) {
      const errCode = c.j?.error?.code; const errMsg = String(c.j?.error?.message ?? '').slice(0, 120);
      if (errCode === 10 || errCode === 200) throw new Error(`AUTH_META: Instagram container creation failed (code ${errCode}): ${errMsg}. Check: (1) Page is assigned to channel, (2) app has instagram_basic + pages_show_list scopes, (3) IG account is professional (Creator/Business).`);
      if (!viaUrl) throw new Error(`PUBLIC_URL_REQUIRED: Meta refused the resumable container (${errMsg}). ${NEED}`);
      throw fail('container', c);
    }
    if (!viaUrl) {
      const size = (await stat(s.file)).size; const up = await call(`${rupload()}/ig-api-upload/${VER}/${id}`, { method: 'POST', headers: { authorization: `OAuth ${tok}`, offset: '0', file_size: String(size) }, body: await readFile(s.file), timeoutMs: 600_000 });
      if (!up.j?.success) throw new Error(`PUBLIC_URL_REQUIRED: ${fail('resumable upload', up).message}. ${NEED}`);
    }
    for (let i = 0; i < 20; i++) { // docs: poll about once a minute for up to 5 minutes
      const g = await call(`${graph()}/${id}?${form({ fields: 'status_code,status', access_token: tok })}`); const sc = g.j?.status_code;
      if (sc === 'FINISHED') {
        const pub = await call(`${graph()}/${ig}/media_publish`, { method: 'POST', body: form({ creation_id: String(id), access_token: tok }) });
        if (!pub.j?.id) {
          // HTTP 400 invalidPublish: container was created but publishing failed
          const pubCode = pub.j?.error?.code; const pubMsg = String(pub.j?.error?.message ?? '').slice(0, 120);
          if (pubCode === 10 || pubCode === 200 || /invalidPublish/i.test(pubMsg)) throw new Error(`INVALID_PUBLISH: Instagram media_publish failed (code ${pubCode}): ${pubMsg}. The video URL may not be accessible to Meta, or the container expired. Verify PUBLIC_URL is reachable from the internet.`);
          throw fail('media_publish', pub);
        }
        return `instagram:${pub.j.id}`;
      }
      if (sc === 'ERROR' || sc === 'EXPIRED') throw new Error(`instagram container ${sc}: ${String(g.j?.status ?? '').slice(0, 120)}`);
      await sleep(pollMs());
    }
    throw new Error('NOT_READY: Instagram is still processing the Reel; retry later');
  }
}
