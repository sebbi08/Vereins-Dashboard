import { onBeforeUnmount } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { useConfirmAction } from './useConfirmAction';

interface ActiveGuard {
  /** Dirty and not yet allowed to leave */
  blocksLeave(): boolean;
  allowLeave(): void;
}

/** The guards of the forms mounted right now. */
const activeGuards = new Set<ActiveGuard>();

/** Whether a mounted form has unsaved changes, e.g. before signing out. */
export function hasUnsavedChanges(): boolean {
  return [...activeGuards].some((guard) => guard.blocksLeave());
}

/** Lets every mounted form go without asking again, once the user chose to discard. */
export function discardUnsavedChanges(): void {
  for (const guard of activeGuards) guard.allowLeave();
}

/**
 * Warns before unsaved form changes are lost: navigating inside the app asks for confirmation,
 * closing or reloading the tab triggers the browser's own prompt. Call `allowLeave()` right
 * before navigating away after a successful save.
 */
export function useUnsavedChangesGuard(isDirty: () => boolean) {
  const { confirmAction } = useConfirmAction();
  let leaveAllowed = false;
  const guard: ActiveGuard = {
    blocksLeave: () => !leaveAllowed && isDirty(),
    allowLeave() {
      leaveAllowed = true;
    },
  };
  activeGuards.add(guard);

  onBeforeRouteLeave(async () => {
    if (!guard.blocksLeave()) return true;
    return confirmAction({
      message: 'You have unsaved changes. Leave this page and discard them?',
      header: 'Unsaved changes',
      acceptLabel: 'Discard changes',
      rejectLabel: 'Keep editing',
      danger: true,
    });
  });

  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (!guard.blocksLeave()) return;
    event.preventDefault();
    // Older browsers only show the prompt when returnValue is set
    event.returnValue = '';
  }
  window.addEventListener('beforeunload', onBeforeUnload);
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    activeGuards.delete(guard);
  });

  return { allowLeave: guard.allowLeave };
}
