// Event dispatch of the real app (stage 3d). bindAppEvents() registers the listeners in the
// original order (tests/fixtures/app-listener-order.js), and each listener still checks in the
// original order. The role handlers in events-admin.js, events-student.js and events-teacher.js
// keep their `return;` lines unchanged: returning stops the event as before, and only reaching
// their end returns CONTINUE so that the dispatcher goes on.
import { appState, photoPreviews, feedbackDrafts } from './state.js';
import { newDraft } from '../domain.js';
import { isStudentActivity } from '../student-activities.js';
import { searchActivityResearch } from '../activity-research.js';
import { stickerDraftKey } from '../feedback-notes.js';
import { submitLogin, submitGoogleLogin, connectGoogleAccount, endSession } from './session.js';
import {
  invalidateDraftChatContext,
  clearExpressionSession,
  hasPendingExpressionDrafts,
  switchExpression,
  openExpressionPicker,
  applyExcerpt,
  resetPhotoAnalysis,
  changeAiConsent,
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
  noticePreference,
  worksheets,
  photoAnalysis,
  chat,
  admin,
  researchAdmin,
  adminDirectory,
  accountManagement,
  classRequests,
  research,
  studentStart,
  studentHistory,
  staffAdmin,
  staffAccess,
  helpRequests,
  excellence,
  accountManagementAvailable,
} from './controllers.js';
import { handleAdminClick, handleAdminChange, openAdminTask } from './events-admin.js';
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
        link?.getAttribute('href') === '#/student/chat' &&
        appState.session.role === 'student' &&
        isStudentActivity(appState.activityPage) &&
        appState.activityPage !== 'chat'
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        switchExpression('chat');
        return;
      }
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
      // Stage 7: leaving 마음 달력 with an unsaved 마음 돌아보기 asks first, and a record opened from
      // the calendar is remembered so its "뒤로" returns to the same period and day.
      if (
        link &&
        !event.defaultPrevented &&
        !appState.mutationBusy &&
        appState.session.role === 'student' &&
        studentHistory.followLink(link)
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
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
      studentHistory.dismiss(event);
    },
    true,
  );
  window.addEventListener('beforeunload', event => {
    if (hasActivityChanges() || hasPendingExpressionDrafts() || studentHistory.hasUnsaved()) {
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

    if (appState.session.role === 'student' && !appState.mutationBusy) {
      const expression = event.target.closest('[data-expression-go]');
      if (expression) {
        switchExpression(expression.dataset.expressionGo);
        return;
      }
      if (appState.activityPage === 'chat' && !chat.state.busy && !chat.state.continuation) {
        if (event.target.closest('[data-expression-open]')) {
          openExpressionPicker();
          renderPreservingFocus();
          document.querySelector('.chat-expression-options input')?.focus();
          return;
        }
        if (event.target.closest('[data-expression-excerpt]') && appState.expressionPicker) {
          appState.expressionPicker.excerptOpen = !appState.expressionPicker.excerptOpen;
          renderPreservingFocus();
          document.querySelector('#expression-source')?.focus();
          return;
        }
        if (event.target.closest('[data-expression-apply]')) {
          applyExcerpt();
          return;
        }
      }
    }
    const requestButton = event.target.closest('#class-requests [data-request-action]');
    if (requestButton) {
      if (!appState.mutationBusy && !appState.adminDirectoryDenied && appState.session.user) {
        const { requestAction, id, kind } = requestButton.dataset;
        await classRequests.act(requestAction, id, kind);
      }
      return;
    }
    // Administrator staff pages and teacher duty pages (docs/ROLES_AND_FIRST_LOGIN_20261220.md).
    const staffButton = event.target.closest('[data-staff-action]');
    if (staffButton) {
      if (
        appState.session.role === 'admin' &&
        !appState.adminDirectoryDenied &&
        !appState.mutationBusy
      )
        await staffAdmin.click(staffButton);
      return;
    }
    const dutyButton = event.target.closest('[data-duty-action]');
    if (dutyButton) {
      if (appState.session.role === 'teacher' && !appState.mutationBusy)
        staffAccess.click(dutyButton);
      return;
    }
    // 우수작 선정 (src/excellence.js): the temporary administrator page, the admin's result list.
    const excellenceButton = event.target.closest('[data-excellence-action]');
    if (excellenceButton) {
      if (['teacher', 'admin'].includes(appState.session.role) && !appState.mutationBusy)
        excellence.click(excellenceButton);
      return;
    }
    // Stage 8 help requests: the student page and the teacher list (src/help-requests.js).
    const helpButton = event.target.closest('[data-help-action]');
    if (helpButton) {
      if (['student', 'teacher'].includes(appState.session.role) && !appState.mutationBusy)
        await helpRequests.click(helpButton);
      return;
    }
    const decision = event.target.closest('[data-consent-action]')?.dataset.consentAction;
    if (decision && appState.session.role === 'student' && !appState.mutationBusy) {
      if (decision === 'accept' || decision === 'decline')
        await changeAiConsent('service', decision === 'accept');
      if (decision === 'history') await aiConsent.history();
      if (decision === 'retry') {
        aiConsent.retry();
        renderPreservingFocus();
      }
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
    if (classRequests.input(event) || worksheets.input(event)) return;
    if (helpRequests.input(event)) return;
    if (appState.session.role === 'admin' && staffAdmin.input(event)) return;
    if (appState.session.role === 'teacher' && excellence.input(event)) return;
    // 우리 반 기록: the homeroom comment keeps its draft without a redraw (src/staff-access.js).
    if (appState.session.role === 'teacher' && staffAccess.input(event)) return;
    // Stage 7: the "마음 돌아보기" note keeps its draft without a redraw (Korean input stays whole).
    if (studentHistory.input(event)) return;
    const target = event.target;
    // The three search fields re-render the page. While a Korean syllable is still being
    // composed that would break it, so they wait for the compositionend listener below.
    if (appState.session.role === 'admin' && target.id === 'admin-directory-search') {
      if (!event.isComposing) adminDirectory.setQuery(target.value);
      return;
    }
    if (target.id === 'custom-emotion') {
      appState.draft.pendingEmotion = target.value;
      return;
    }
    if (target.id === 'color-meaning') {
      if (appState.draft.colorName !== target.value) invalidateDraftChatContext();
      appState.draft.colorName = target.value;
      return;
    }
    if (target.dataset?.summaryField && appState.session.role === 'student') {
      chat.setSummaryField(target.dataset.summaryField, target.value);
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
    if (target.id === 'journal-title') {
      if (appState.draft.title !== target.value) invalidateDraftChatContext();
      appState.draft.title = target.value;
    }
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
      target.dataset.composing = String(event.isComposing === true);
      appState.recordQuery = target.value;
      if (!event.isComposing) renderPreservingFocus();
    }
    if (target.id === 'teacher-feedback') {
      // A class snapshot that arrives mid-syllable waits for compositionend (render.js).
      target.dataset.composing = String(event.isComposing === true);
      feedbackDrafts.set(target.closest('form').dataset.id, target.value);
    }
    if (target.hasAttribute('data-feedback-sticker') && target.checked)
      feedbackDrafts.set(stickerDraftKey(target.closest('form').dataset.id), target.value);
  });
  app.addEventListener('compositionend', event => {
    if (classRequests.input(event)) return;
    if (helpRequests.input(event)) return;
    if (appState.session.role === 'admin' && staffAdmin.input(event)) return;
    if (appState.session.role === 'teacher' && excellence.input(event)) return;
    if (appState.session.role === 'teacher' && staffAccess.input(event)) return;
    if (studentHistory.input(event)) return;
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
      delete target.dataset.composing;
      appState.recordQuery = target.value;
      renderPreservingFocus();
    }
    if (target.id === 'teacher-feedback') {
      delete target.dataset.composing;
      feedbackDrafts.set(target.closest('form').dataset.id, target.value);
      if (target.dataset.renderDeferred === 'true') {
        delete target.dataset.renderDeferred;
        renderPreservingFocus();
      }
    }
  });
  app.addEventListener('change', async event => {
    if (classRequests.change(event) || (await worksheets.change(event))) return;
    if (appState.session.role === 'admin' && staffAdmin.change(event.target)) return;
    if (appState.session.role === 'teacher' && staffAccess.change(event.target)) return;
    if (appState.session.role === 'teacher' && excellence.change(event.target)) return;
    if (helpRequests.change(event)) return;
    const target = event.target;
    if (appState.session.role === 'admin' && (await handleAdminChange(target)) !== CONTINUE) return;
    if (handleStudentChange(target) !== CONTINUE) return;
    if (
      target.id === 'private-only' &&
      appState.session.role === 'student' &&
      !appState.mutationBusy
    ) {
      appState.draft.privateOnly = target.checked;
      renderPreservingFocus();
      return;
    }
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
      if (hasPendingExpressionDrafts()) {
        target.value = appState.repository.classId;
        toast('작성 중인 활동이 있어요. 홈에서 이어 써서 저장하거나 정리한 뒤 학급을 바꿔 주세요.');
        return;
      }
      // Stage 7: a class change starts a new session store, which would drop the unsaved note.
      if (studentHistory.hasUnsaved()) {
        target.value = appState.repository.classId;
        toast('쓰고 있는 마음 돌아보기가 있어요. 저장하거나 정리한 뒤 학급을 바꿔 주세요.');
        return;
      }
      clearExpressionSession();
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
      // A class emits several snapshots while it loads. Wait for the full set
      // before mounting the teacher's search box and enabling Korean input.
      const request = appState.session.role === 'teacher' ? Symbol() : null;
      appState.teacherClassRequest = request;
      try {
        await repository.selectClass(target.value);
      } catch {
        if (
          version !== appState.sessionVersion ||
          repository !== appState.repository ||
          request !== appState.teacherClassRequest
        )
          return;
        appState.dataError = '승인된 학급을 불러올 수 없어요.';
      } finally {
        if (
          version === appState.sessionVersion &&
          repository === appState.repository &&
          request === appState.teacherClassRequest
        ) {
          appState.teacherClassRequest = null;
          render();
        }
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
    if (appState.session.role === 'student' && noticePreference.ownsStorageKey(event.key)) {
      renderPreservingFocus();
    }
  });
  app.addEventListener('submit', async event => {
    const form = event.target;
    // Every form of the app is handled here or by a controller, none submits natively: stop the
    // native submission first, before any await (a form sent by requestSubmit() from a script,
    // such as the chat Enter key or the leave dialog's save, would navigate otherwise). A
    // <form method="dialog"> still closes its dialog.
    if (form.method !== 'dialog') event.preventDefault();
    // 우리 반 기록: a homeroom comment goes to the staff-access server (src/staff-access.js).
    // Synchronous check, so every other form still calls preventDefault in time.
    if (appState.session.role === 'teacher' && staffAccess.submit(event)) return;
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
    // 가입·학급 신청 관리 search (stage 3A): the controller applies the typed words to the list.
    if (form.id === 'class-request-search') {
      if (
        appState.session.role === 'admin' &&
        !appState.mutationBusy &&
        !appState.adminDirectoryDenied &&
        appState.session.user
      )
        await classRequests.act('list-search');
      return;
    }
    if (form.id === 'research-search-form') {
      event.preventDefault();
      if (appState.session.role === 'student' && isStudentActivity(currentActivityPage())) {
        if (!aiConsent.state.research) return;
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
    if (form.id === 'auto-sharing-form') {
      event.preventDefault();
      if (
        appState.session.role !== 'student' ||
        route().page !== 'settings' ||
        aiConsent.state.busy
      )
        return;
      if (event.submitter?.value === 'withdraw') {
        await aiConsent.setAutomatic(null);
        return;
      }
      const scope = appState.repository?.autoScope;
      if (
        !scope?.active ||
        scope.classId !== form.dataset.class ||
        String(scope.teacherEpoch) !== form.dataset.epoch ||
        !aiConsent.state.teacher
      )
        return;
      const color = form.elements.color.checked,
        emotions = form.elements.emotions.checked,
        statistics = form.elements.statistics.checked;
      if (!color && !emotions) {
        toast('자동 공유할 마음색이나 감정을 선택해 주세요.');
        return;
      }
      const current = aiConsent.state.autoShare;
      if (
        current &&
        current.classId === scope.classId &&
        current.teacherEpoch === scope.teacherEpoch &&
        current.color === color &&
        current.emotions === emotions &&
        current.statistics === statistics &&
        current.memberSince?.seconds === scope.memberSince?.seconds &&
        current.memberSince?.nanoseconds === scope.memberSince?.nanoseconds
      ) {
        toast('이미 같은 항목을 선택했어요.');
        return;
      }
      await aiConsent.setAutomatic({
        classId: scope.classId,
        teacherEpoch: scope.teacherEpoch,
        memberSince: scope.memberSince,
        color,
        emotions,
        statistics,
      });
      return;
    }
    // Synchronous check first (see student-history-controller.js), then wait for its save.
    const historySubmit = studentHistory.submit(event);
    if (historySubmit) {
      await historySubmit;
      return;
    }
    if (form.id === 'chat-form') {
      event.preventDefault();
      await sendChatMessage();
      return;
    }
    if (form.id === 'mind-summary-form') {
      event.preventDefault();
      if (appState.session.role === 'student' && chat.confirmSummary())
        document.querySelector('#journal-save-form button[type=submit]')?.focus();
      else document.querySelector('#mind-summary [role=alert]')?.focus?.();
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
    // Stage 7: the back button or a typed address leaving 마음 달력 with an unsaved 마음 돌아보기.
    const calendar = appState.activityGuardBypass ? '' : studentHistory.holdHash(location.hash);
    if (calendar) {
      history.replaceState(null, '', calendar);
      render();
      return;
    }
    appState.activityGuardBypass = false;
    const page = route().page;
    if (page !== 'photo') {
      discardPhotoLoad();
      photoAnalysis.cancel({ notify: false });
    }
    if (!['chat', 'assist'].includes(page)) {
      appState.expressionPicker = null;
      if (!chat.state.continuation && appState.hasDraftChatContext) invalidateDraftChatContext();
    }
    research.reset({ keepConsent: true });
    if (!['chat', 'assist'].includes(page)) chat.cancel();
    render(true);
    openAdminTask(route());
  });
}
// Returned by a role handler that reached its end without stopping the event.
export const CONTINUE = Symbol('continue');
