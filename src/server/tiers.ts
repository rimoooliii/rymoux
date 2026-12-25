// Delegation tiers: the user's named ways of doing delegated work, and the global limits. No Node imports (shared with the page).
import type { DelegationSettings, Tier } from "./types.js";

/** dsh's own default model (DeepSeek-V4.1-Flash), as its ACP model option spells it. */
export const dshFlash = '["deepseek-official","deepseek-flash"]';

export const defaultDelegation: DelegationSettings = {
  tiers: [
    { id: "primary", name: "主力", purpose: "难度高、需要判断力、改错代价大的调研或改动", runtimeId: "claude", web: true, writes: true },
    { id: "economy", name: "经济", purpose: "大量阅读和检索、机械改动、跑测试", runtimeId: "dsh", model: dshFlash, web: true, writes: true },
  ],
  defaultTier: "economy", maxTasks: 10, concurrency: 4, timeLimitMinutes: 30, toolLimit: 200, autoContinue: true, autoContinueRounds: 5,
};

const whole = (value: unknown, min: number, max: number, fallback: number) =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max ? value as number : fallback;

/** Settings as stored, from any earlier shape (DLG1 stored { primary, economy } profiles), made complete. */
export function normalizeDelegation(stored: unknown): DelegationSettings {
  const value = (stored ?? {}) as Partial<DelegationSettings> & { primary?: { runtimeId?: string; model?: string }; economy?: { runtimeId?: string; model?: string } };
  let tiers = Array.isArray(value.tiers) ? value.tiers.filter((tier): tier is Tier => typeof tier?.id === "string" && typeof tier.name === "string" && typeof tier.runtimeId === "string") : undefined;
  if (!tiers && (value.primary || value.economy)) {
    tiers = defaultDelegation.tiers.map((tier) => {
      const old = tier.id === "primary" ? value.primary : value.economy;
      return old?.runtimeId ? { ...tier, runtimeId: old.runtimeId, ...(old.model ? { model: old.model } : old.runtimeId !== tier.runtimeId ? { model: undefined } : {}) } : tier;
    });
  }
  tiers = (tiers?.length ? tiers : defaultDelegation.tiers).map((tier) => ({ ...tier, purpose: tier.purpose ?? "", web: tier.web !== false, writes: tier.writes !== false }));
  const defaultTier = tiers.some(({ id }) => id === value.defaultTier) ? value.defaultTier! : tiers.find(({ id }) => id === defaultDelegation.defaultTier)?.id ?? tiers[0].id;
  return {
    tiers, defaultTier,
    maxTasks: whole(value.maxTasks, 1, 50, defaultDelegation.maxTasks),
    concurrency: whole(value.concurrency, 1, 20, defaultDelegation.concurrency),
    timeLimitMinutes: whole(value.timeLimitMinutes, 1, 600, defaultDelegation.timeLimitMinutes),
    toolLimit: whole(value.toolLimit, 1, 10_000, defaultDelegation.toolLimit),
    autoContinue: value.autoContinue !== false,
    autoContinueRounds: whole(value.autoContinueRounds, 0, 50, defaultDelegation.autoContinueRounds),
  };
}

/** The tier a task asked for by name (or id); an unknown or missing name gets the default tier and says so. */
export function resolveTier(settings: DelegationSettings, asked?: string): { tier: Tier; note?: string } {
  const fallback = settings.tiers.find(({ id }) => id === settings.defaultTier) ?? settings.tiers[0];
  if (!asked) return { tier: fallback };
  const found = settings.tiers.find(({ name, id }) => name === asked || id === asked);
  return found ? { tier: found } : { tier: fallback, note: `没有名为「${asked}」的档次，已用默认档「${fallback.name}」执行` };
}

export const abilities = (tier: Pick<Tier, "web" | "writes">) => [tier.web ? "能联网" : "不能联网", tier.writes ? "能改文件" : "只读"].join("、");

/** What the main agent is told about tiers: names, purposes and abilities, never models, so swapping a model keeps
 * the guidance (and the agent's cache) unchanged. */
export function tierGuide(settings: DelegationSettings) {
  const fallback = settings.tiers.find(({ id }) => id === settings.defaultTier) ?? settings.tiers[0];
  return "可用档次（tier 填名称，不填用默认档「" + fallback.name + "」）：\n" +
    settings.tiers.map((tier) => `- ${tier.name}：${tier.purpose || "（未写用途）"}；${abilities(tier)}`).join("\n");
}

/** Runtimes measured unable to go online as workers, with the reason shown in settings (see docs/design.md, 下派). */
export const webUnsupported: Record<string, string> = {};
