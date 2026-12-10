// Administrator clicks and changes of the real app (moved unchanged from src/main.js, stage 3d).
// Called by src/app/events.js only for the admin role; returns CONTINUE when nothing stopped.
import { appState } from './state.js';
import {
  admin,
  researchAdmin,
  adminDirectory,
  accountManagement,
  accountManagementAvailable,
} from './controllers.js';
import { CONTINUE } from './events.js';
export async function handleAdminClick(button, action) {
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
        document.getElementById('account-change-type')?.focus();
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
      const target =
        document.querySelector('#approval-form') ||
        document.querySelector('#admin-approval-section');
      target?.scrollIntoView({ block: 'start', behavior: 'instant' });
      target?.querySelector('select,button')?.focus({ preventScroll: true });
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
