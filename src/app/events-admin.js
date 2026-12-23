// Administrator clicks and changes of the real app (moved unchanged from src/main.js, stage 3d).
// Called by src/app/events.js only for the admin role; returns CONTINUE when nothing stopped.
import { appState } from './state.js';
import {
  admin,
  researchAdmin,
  adminDirectory,
  classManagement,
  classManagementAvailable,
  accountManagement,
  accountManagementAvailable,
  rosterAdmin,
} from './controllers.js';
import { CONTINUE } from './events.js';
// Shortcuts may navigate to an editor or a filtered list, never to an apply action.
export function openAdminTask({ role, page, id }) {
  if (role !== 'admin' || appState.session.role !== 'admin' || appState.adminDirectoryDenied || !id)
    return;
  const reveal = selector => {
    const node = document.querySelector(selector);
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  if (page === 'classes' && classManagementAvailable()) {
    if (id === 'create') {
      classManagement.startCreate();
      reveal('#class-editor-name');
    } else if (id === 'move' || id === 'no-teacher') {
      void classManagement.openAssignmentList(id);
      reveal('#class-list-query');
    } else return;
  } else if (page === 'users' && ['pending', 'unassigned', 'disabled'].includes(id)) {
    adminDirectory.reset();
    void adminDirectory.updateFilters(
      id === 'disabled'
        ? { status: 'disabled' }
        : { role: id === 'pending' ? 'pending' : 'unassigned-student' },
      { refresh: true },
    );
    reveal(id === 'disabled' ? '#admin-directory-status' : '#admin-directory-role');
  } else return;
  history.replaceState(null, '', '#/admin/' + page);
}
export async function handleAdminClick(button, action) {
  // 학생 명렬 (src/roster-admin.js): every roster button belongs to the roster page.
  if (action.startsWith('roster-')) {
    if (classManagementAvailable() && !appState.adminDirectoryDenied)
      await rosterAdmin.click(button);
    return;
  }
  if (accountManagementAvailable() && !appState.adminDirectoryDenied) {
    const operations = {
      'account-open-confirm': () => accountManagement.openConfirmation(),
      'account-cancel-confirm': () => accountManagement.cancelConfirmation(),
      'account-apply': () => accountManagement.apply(),
      'account-retry-apply': () => accountManagement.retryApply(),
      'account-recover': () => accountManagement.recover(button.dataset.operationId),
      'account-history-reload': () => accountManagement.loadHistory(),
      'account-history-next': () => accountManagement.loadHistory({ next: true }),
      'account-clear-target': () => accountManagement.clearTarget(),
    };
    if (action === 'account-management-open') {
      const user = adminDirectory.state.users.find(
        item => item.uid === button.dataset.uid && item.uid !== appState.session.user.uid,
      );
      if (user) {
        accountManagement.selectTarget(user);
      }
      return;
    }
    if (Object.hasOwn(operations, action)) {
      await operations[action]();
      return;
    }
  }
  if (action === 'directory-reload' && !adminDirectory.state.loading)
    await adminDirectory.load({ refresh: true });
  if (action === 'directory-prev' && !adminDirectory.state.loading)
    await adminDirectory.load({ page: adminDirectory.state.page - 1 });
  if (action === 'directory-next' && !adminDirectory.state.loading)
    await adminDirectory.load({ page: adminDirectory.state.page + 1 });
  if (action === 'directory-approval') {
    const user = adminDirectory.state.users.find(
      item => item.uid === button.dataset.uid && item.approvalEligible,
    );
    if (user) {
      await admin.openTarget(user.uid);
    }
  }
  if (action === 'research-admin-load') await researchAdmin.load();
  if (action === 'research-admin-choose') researchAdmin.choose(button.dataset.id);
  if (action === 'research-admin-new') researchAdmin.choose('');
  if (action === 'research-admin-refresh')
    await researchAdmin.refresh(button.dataset.id, Number(button.dataset.version));
  if (action === 'research-admin-withdraw')
    await researchAdmin.withdraw(button.dataset.id, Number(button.dataset.version));
  if (action === 'admin-reload') await admin.load();
  if (action === 'admin-next') await admin.load(true);
  if (action === 'admin-select') admin.select(button.dataset.uid);
  if (action === 'admin-verify') await admin.verify(button.dataset.uid);
  return CONTINUE;
}
export async function handleAdminChange(target) {
  if (
    classManagementAvailable() &&
    !appState.adminDirectoryDenied &&
    (await rosterAdmin.change(target))
  )
    return;
  if (accountManagementAvailable() && !appState.adminDirectoryDenied) {
    if (target.id === 'account-change-type') {
      accountManagement.setChangeType(target.value);
      return;
    }
    if (target.id === 'account-next-role') {
      accountManagement.setRole(target.value);
      return;
    }
    if (target.id === 'account-next-disabled') {
      accountManagement.setDisabled(target.value === 'disabled');
      return;
    }
    if (target.id === 'account-change-reason') {
      accountManagement.setReason(target.value);
      return;
    }
  }
  const field = {
    'admin-directory-role': 'role',
    'admin-directory-status': 'status',
    'admin-directory-sort': 'sort',
    'admin-directory-direction': 'direction',
    'admin-directory-page-size': 'pageSize',
  }[target.id];
  if (field) {
    await adminDirectory.updateFilters({
      [field]: field === 'pageSize' ? Number(target.value) : target.value,
    });
    return;
  }
  if (target.id === 'approval-role' && appState.session.role === 'admin') {
    admin.setRole(target.value);
    return;
  }
  if (target.id === 'approval-confirm' && appState.session.role === 'admin') {
    admin.confirm(target.checked);
    return;
  }
  return CONTINUE;
}
