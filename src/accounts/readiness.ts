import type { Store } from '../db.ts';
import type { Config } from '../config.ts';
import { publishMode } from '../config.ts';
import { listChannels } from '../channels.ts';
import { listDestinations, type Destination } from './destinations.ts';
import { channelQuota } from '../publish/service.ts';

/**
 * Per-account publish readiness, from STORED facts only (nothing is probed live here, nothing is guessed).
 * "Connected" is never "ready": every check is its own field, and anything that has not actually been measured says so ('not_tested').
 */
export type Check = 'ok' | 'fail' | 'unknown' | 'not_tested';
export interface Readiness {
  id: string; name: string; platform: string; channel: string | null; enabled: boolean;
  connected: Check; tokenValid: Check; verified: Check; uploadTest: Check; quota: Check; gates: Check;
  quotaInfo: { cap: number; used: number; remaining: number } | null;
  lastUploadAt: string | null; verifiedAt: string | null;
  publishReady: boolean; blockers: string[];
}
const PLAT: Record<string, string> = { youtube: 'youtube_shorts', facebook: 'facebook_reels', instagram: 'instagram_reels', tiktok: 'tiktok' };

export interface ReadyCtx { mode: string; gatesOpen: boolean; quotaInfo: { cap: number; used: number; remaining: number } | null }
/** Pure: one destination + measured context -> readiness (unit-testable without any platform). */
export function evaluateReadiness(d: Destination, ctx: ReadyCtx): Readiness {
  const blockers: string[] = [];
  const connected: Check = d.status === 'disconnected' ? 'fail' : 'ok';
  const tokenValid: Check = d.status === 'connected' ? 'ok' : d.status === 'unverified' ? 'unknown' : 'fail';
  const verified: Check = d.verifiedAt ? 'ok' : 'not_tested';
  const uploadTest: Check = d.lastUploadAt ? 'ok' : 'not_tested';
  const quota: Check = ctx.quotaInfo ? (ctx.quotaInfo.remaining > 0 ? 'ok' : 'fail') : 'unknown';
  const gates: Check = ctx.gatesOpen ? 'ok' : 'fail';
  if (!d.enabled) blockers.push('account disabled');
  if (connected !== 'ok') blockers.push('not connected');
  if (tokenValid === 'fail') blockers.push(d.status === 'expired' ? 'token expired/revoked - reconnect' : 'login missing');
  if (tokenValid === 'unknown') blockers.push('login not verified yet');
  if (!d.channelSlug) blockers.push('no channel assigned');
  if (quota === 'fail') blockers.push('daily quota used up');
  if (gates === 'fail') blockers.push(ctx.mode === 'DRY_RUN' ? 'PUBLISH_MODE is DRY_RUN (nothing leaves the device)' : 'publish gate is off');
  if (blockers.length === 0 && verified !== 'ok') blockers.push('never verified against the platform');
  return { id: d.id, name: d.name, platform: d.platform, channel: d.channelSlug, enabled: d.enabled, connected, tokenValid, verified, uploadTest, quota, gates, quotaInfo: ctx.quotaInfo, lastUploadAt: d.lastUploadAt, verifiedAt: d.verifiedAt, publishReady: blockers.length === 0, blockers };
}

export function accountReadiness(store: Store, cfg: Config): Readiness[] {
  const chans = listChannels(store); const mode = publishMode(); const gatesOpen = mode !== 'DRY_RUN' && !!cfg.gates.publishEnabled;
  return listDestinations(store, cfg).map((d) => {
    let quotaInfo: ReadyCtx['quotaInfo'] = null; const ch = chans.find((c) => c.slug === d.channelSlug);
    if (ch && PLAT[d.platform]) { try { quotaInfo = channelQuota(store, cfg, ch, PLAT[d.platform]!); } catch { quotaInfo = null; } }
    return evaluateReadiness(d, { mode, gatesOpen, quotaInfo });
  });
}
