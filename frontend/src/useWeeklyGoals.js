// The weekly goals state for the whole app (App.jsx calls this once and hands
// the result to the sidebar, the Dashboard's "This week" card and Chat).
// Progress is derived during render from the jobs, the chat history and the
// stored goals; the effects below only write back to localStorage (follow-up
// tracking, weeks met, milestones), through external stores, so the views
// update from the store instead of from state set in an effect.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  CHATS_SAVED, GOALS_CHANGED, GOALS_KEY, MILESTONES_KEY, bestOpenMatch, createLocalStore, dismissMilestone,
  encouragement, normalizeGoalState, normalizeMilestones, normalizeTargets, pendingMilestone, reachedMilestones,
  trackFollowUps, updateMilestones, weekOf, weeklyProgress, withMetWeek,
} from './goals';
import { CONVERSATIONS_KEY, normalizeState } from './chatStorage';
import { localISODate } from './jobFilters';

export const goalsStore = createLocalStore(GOALS_KEY, normalizeGoalState, [GOALS_CHANGED]);
export const milestonesStore = createLocalStore(MILESTONES_KEY, normalizeMilestones, [GOALS_CHANGED]);
// Chat writes its own key; it fires CHATS_SAVED after each save (ChatView.commit).
const chatsStore = createLocalStore(CONVERSATIONS_KEY, (v) => normalizeState(v).conversations, [CHATS_SAVED]);

const announce = () => {
  try { window.dispatchEvent(new Event(GOALS_CHANGED)); } catch { /* no window */ }
};

/**
 * `jobs`: the job list; `ready`: true once it has loaded at least once (before
 * that nothing is tracked or recorded, so an empty first render cannot count
 * as "no follow-ups" or seed the milestones).
 */
export default function useWeeklyGoals({ jobs = [], ready = false } = {}) {
  const state = useSyncExternalStore(goalsStore.subscribe, goalsStore.get, goalsStore.get);
  const milestones = useSyncExternalStore(milestonesStore.subscribe, milestonesStore.get, milestonesStore.get);
  const conversations = useSyncExternalStore(chatsStore.subscribe, chatsStore.get, chatsStore.get);
  const today = localISODate();
  const week = useMemo(() => weekOf(today), [today]);

  const log = useMemo(
    () => (ready ? trackFollowUps(state.followUps, jobs, week) : state.followUps),
    [ready, state.followUps, jobs, week],
  );
  const progress = useMemo(
    () => weeklyProgress({ jobs, conversations, targets: state.targets, followUpLog: log, week }),
    [jobs, conversations, state.targets, log, week],
  );
  const metWeeks = withMetWeek(state.metWeeks, week, ready && progress.allMet);
  const reached = useMemo(() => reachedMilestones(jobs, metWeeks, week), [jobs, metWeeks, week]);
  const match = useMemo(() => bestOpenMatch(jobs, week), [jobs, week]);
  const line = useMemo(() => encouragement(progress, match), [progress, match]);

  // Write back what this render derived (only when it changed).
  useEffect(() => {
    if (!ready) return;
    if (log !== state.followUps || metWeeks !== state.metWeeks) {
      goalsStore.set({ ...state, followUps: log, metWeeks });
    }
  }, [ready, log, metWeeks, state]);

  useEffect(() => {
    if (!ready) return;
    const next = updateMilestones(milestones, reached, new Date().toISOString());
    if (next !== milestones) milestonesStore.set(next);
  }, [ready, reached, milestones]);

  const setTargets = useCallback((targets) => {
    const current = goalsStore.get();
    goalsStore.set({ ...current, targets: normalizeTargets(targets) });
    announce();
  }, []);
  const setCollapsed = useCallback((collapsed) => {
    const current = goalsStore.get();
    goalsStore.set({ ...current, collapsed: Boolean(collapsed) });
  }, []);
  const dismiss = useCallback((id) => {
    const current = milestonesStore.get();
    const next = dismissMilestone(current, id);
    if (next !== current) milestonesStore.set(next);
  }, []);

  return {
    ready,
    week,
    progress,
    targets: state.targets,
    collapsed: state.collapsed,
    line,
    match,
    milestone: ready ? pendingMilestone(milestones) : null,
    setTargets,
    setCollapsed,
    dismissMilestone: dismiss,
  };
}
