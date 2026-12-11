// Event dispatch of the real app (stage 3d). bindAppEvents() registers the listeners in the
// original order (tests/fixtures/app-listener-order.js), and each listener still checks in the
// original order. The role handlers in events-admin.js, events-student.js and events-teacher.js
// keep their `return;` lines unchanged: returning stops the event as before, and only reaching
// their end returns CONTINUE so that the dispatcher goes on.
import { appState, photoPreviews, feedbackDrafts } from './state.js';
import { newDraft } from '../domain.js';
import { isStudentActivity } from '../student-activities.js';
import { searchActivityResearch } from '../activity-research.js';
import { submitLogin, submitGoogleLogin, connectGoogleAccount, endSession } from './session.js';
import {
  invalidateDraftChatContext,
  resetPhotoAnalysis,
  applyAiConsent,
  discardPhotoLoad,
  currentActivityPage,
  researchContext,
  hasActivityChanges,
  requestActivityLeave,
  finishChatActivity,
  discardActivity,
  saveLeavingActivity,
} from './student-activity.js';
import { submitRecordMutation } from './record-mutations.js';
import { app, route, toast, render, renderPreservingFocus } from './render.js';
import {
  aiConsent,
  worksheets,
  photoAnalysis,
  chat,
  admin,
  researchAdmin,
  adminDirectory,
  accountManagement,
  research,
  studentStart,
  accountManagementAvailable,
} from './controllers.js';
import { handleAdminClick, handleAdminChange } from './events-admin.js';
import { handleStudentClick, handleStudentChange, sendChatMessage } from './events-student.js';
import { handleTeacherClick, handleTeacherChange } from './events-teacher.js';
// src/main.js calls this once, after createControllers(). The registration order is the
// original one and is checked by tests/firebase-e2e/listener-order.spec.js.
export function bindAppEvents() {
  app.addEventListener(
    'click',
    event => {
      const link = event.target.closest('a[href^="#/"]');
      if (
        link &&
        !appState.mutationBusy &&
        link.getAttribute('href') !== location.hash &&
        hasActivityChanges()
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        requestActivityLeave(link.getAttribute('href'));
      }
    },
    true,
  );
  app.addEventListener(
    'cancel',
    event => {
      if (event.target.id === 'activity-leave-dialog') {
        event.preventDefault();
        appState.activityLeaveTarget = '';
        render();
      }
    },
    true,
  );
  window.addEventListener('beforeunload', event => {
    if (hasActivityChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  app.addEventListener('click', async event => {
    if (appState.mutationBusy && event.target.closest('a[href^="#/"]')) {
      event.preventDefault();
      toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');
      return;
    }

    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'logout') {
      await endSession();
      return;
    }
    if (appState.mutationBusy) {
      event.preventDefault();
      toast('저장 중이에요. 완료될 때까지 잠시 기다려 주세요.');
      return;
    }
    if (action === 'activity-home') {
      requestActivityLeave();
      return;
    }
    if (action === 'activity-chat-finish') {
      if (chat.state.draft.trim()) {
        requestActivityLeave();
      } else finishChatActivity();
      return;
    }
    if (action === 'activity-leave-cancel') {
      appState.activityLeaveTarget = '';
      render();
      return;
    }
    if (action === 'activity-leave-discard') {
      discardActivity();
      return;
    }
    if (action === 'activity-leave-save') {
      saveLeavingActivity();
      return;
    }
    if (action === 'google-login') {
      await submitGoogleLogin();
      return;
    }
    if (action === 'google-link') {
      await connectGoogleAccount();
      return;
    }
    if (action === 'student-start') {
      if (!appState.providerBusy) await studentStart.start();
      return;
    }
    if (action === 'refresh-role') {
      if (appState.session.status !== 'restoring' && !studentStart.state.busy)
        await appState.authSession?.refresh();
      return;
    }
    if (appState.session.role === 'admin' && (await handleAdminClick(button, action)) !== CONTINUE)
      return;
    if (!appState.session.user || !appState.session.role || appState.mutationBusy) return;
    if (action.startsWith('worksheet-')) {
      await worksheets.click(action, button);
      return;
    }
    if ((await handleStudentClick(button, action)) !== CONTINUE) return;
    if (handleTeacherClick(button, action) !== CONTINUE) return;
    if (action === 'guide') document.querySelector('#guide-dialog').showModal();
  });
  app.addEventListener('input', event => {
    if (worksheets.input(event)) return;
    const target = event.target;
    // The three search fields re-render the page. While a Korean syllable is still being
    // composed that would break it, so they wait for the compositionend listener below.
    if (appState.session.role === 'admin' && target.id === 'admin-directory-search') {
      if (!event.isComposing) adminDirectory.setQuery(target.value);
      return;
    }
    if (target.id === 'color-meaning') {
      appState.draft.colorName = target.value;
      return;
    }
    if (target.id === 'chat-input') {
      appState.chatCompleted = false;
      chat.setDraft(target.value);
      document.querySelector('#chat-count').textContent = target.value.length;
    }
    if (target.id === 'photo-description') {
      photoAnalysis.setDescription(target.value);
      return;
    }
    if (target.id === 'journal-title') appState.draft.title = target.value;
    if (target.id === 'journal-body') {
      if (appState.draft.body !== target.value) invalidateDraftChatContext();
      appState.draft.body = target.value;
      document.querySelector('#body-count').textContent = target.value.length;
    }
    if (target.id === 'teacher-search') {
      appState.teacherQuery = target.value;
      if (!event.isComposing) renderPreservingFocus();
    }
    if (target.id === 'record-search') {
      appState.recordQuery = target.value;
      if (!event.isComposing) renderPreservingFocus();
    }
    if (target.id === 'teacher-feedback')
      feedbackDrafts.set(target.closest('form').dataset.id, target.value);
  });
  app.addEventListener('compositionend', event => {
    const target = event.target;
    if (appState.session.role === 'admin' && target.id === 'admin-directory-search') {
      adminDirectory.setQuery(target.value);
      return;
    }
    if (target.id === 'teacher-search') {
      appState.teacherQuery = target.value;
      renderPreservingFocus();
    }
    if (target.id === 'record-search') {
      appState.recordQuery = target.value;
      renderPreservingFocus();
    }
  });
  app.addEventListener('change', async event => {
    if (await worksheets.change(event)) return;
    const target = event.target;
    if (appState.session.role === 'admin' && (await handleAdminChange(target)) !== CONTINUE) return;
    if (handleStudentChange(target) !== CONTINUE) return;
    if (target.id === 'class-selector') {
      if (hasActivityChanges()) {
        target.value = appState.repository.classId;
        requestActivityLeave();
        return;
      }
      if (appState.mutationBusy) {
        target.value = appState.repository.classId;
        return;
      }
      resetPhotoAnalysis(true);
      chat.reset(false, { keepConsent: true });
      appState.draft = newDraft();
      // Forget the prepared activity too, so the next render reloads the open record instead
      // of keeping the emptied draft (which looked edited and saved as a new record).
      appState.activityKey = '';
      photoPreviews.clear();
      appState.photoRequest++;
      appState.photoBusy = false;
      feedbackDrafts.clear();
      appState.teacherSelected = '';
      appState.teacherDashboard.studentId = '';
      appState.teacherQuery = '';
      appState.teacherFilter = 'all';
      appState.dataError = '';
      // A logout or account change during the load must not receive this class's result.
      const version = appState.sessionVersion,
        repository = appState.repository;
      try {
        await repository.selectClass(target.value);
        if (version !== appState.sessionVersion || repository !== appState.repository) return;
        render();
      } catch {
        if (version !== appState.sessionVersion || repository !== appState.repository) return;
        appState.dataError = '승인된 학급을 불러올 수 없어요.';
        render();
      }
      return;
    }
    if (handleTeacherChange(target) !== CONTINUE) return;
  });
  app.addEventListener('keydown', event => {
    const input = event.target;
    if (
      input.id !== 'chat-input' ||
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing ||
      event.keyCode === 229
    )
      return;
    event.preventDefault();
    if (event.repeat) return;
    if (!input.readOnly && !input.disabled && !chat.state.busy) input.form.requestSubmit();
  });
  window.addEventListener('storage', event => {
    if (appState.session.role === 'student' && aiConsent.ownsStorageKey(event.key)) {
      applyAiConsent();
      renderPreservingFocus();
    }
  });
  app.addEventListener('submit', async event => {
    const form = event.target;
    if (form.id === 'account-change-preview-form') {
      event.preventDefault();
      if (
        appState.session.role === 'admin' &&
        !appState.adminDirectoryDenied &&
        accountManagementAvailable()
      )
        await accountManagement.preview();
      return;
    }
    if (form.id === 'admin-directory-search-form') {
      event.preventDefault();
      if (appState.session.role === 'admin' && !adminDirectory.state.loading)
        await adminDirectory.load({ page: 1 });
      return;
    }
    if (form.id === 'research-search-form') {
      event.preventDefault();
      if (appState.session.role === 'student' && isStudentActivity(currentActivityPage())) {
        const pending = searchActivityResearch(research, researchContext());
        if (research.state.busy)
          document.querySelector('#research-cancel')?.focus({ preventScroll: true });
        await pending;
      }
      return;
    }
    if (form.id === 'research-admin-form') {
      event.preventDefault();
      if (appState.session.role === 'admin') await researchAdmin.submit(new FormData(form));
      return;
    }
    if (form.id === 'chat-form') {
      event.preventDefault();
      await sendChatMessage();
      return;
    }
    if (form.id === 'approval-form') {
      event.preventDefault();
      if (appState.session.role === 'admin') {
        await admin.approve();
        if (appState.session.role === 'admin' && !admin.state.error)
          await adminDirectory.load({ refresh: true });
      }
      return;
    }
    if (form.id === 'login-form') {
      event.preventDefault();
      await submitLogin(form);
      return;
    }
    if (form.id.startsWith('worksheet-')) {
      event.preventDefault();
      if (appState.session.user && appState.repository && !appState.mutationBusy)
        await worksheets.submit(form);
      return;
    }
    if (
      !['journal-save-form', 'sharing-form', 'feedback-form', 'record-delete-form'].includes(
        form.id,
      )
    )
      return;
    await submitRecordMutation(event, form);
  });
  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    document.querySelector('#main-content').focus();
  });
  window.addEventListener('hashchange', () => {
    if (appState.mutationBusy && appState.savingRoute && location.hash !== appState.savingRoute) {
      history.replaceState(null, '', appState.savingRoute);
      toast('저장 중에는 현재 화면에서 기다려 주세요.');
      return;
    }
    if (
      !appState.activityGuardBypass &&
      appState.activityLastHash &&
      location.hash !== appState.activityLastHash &&
      hasActivityChanges()
    ) {
      const target = location.hash;
      history.replaceState(null, '', appState.activityLastHash);
      appState.activityLeaveTarget = target;
      render();
      return;
    }
    appState.activityGuardBypass = false;
    const page = route().page;
    if (page !== 'photo') {
      discardPhotoLoad();
      photoAnalysis.cancel({ notify: false });
    }
    if (page !== 'assist') invalidateDraftChatContext();
    research.reset({ keepConsent: true });
    if (!['chat', 'assist'].includes(page)) chat.cancel();
    render(true);
  });
}
// Returned by a role handler that reached its end without stopping the event.
export const CONTINUE = Symbol('continue');
