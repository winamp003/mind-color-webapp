// Teacher clicks and changes of the real app (moved unchanged from src/main.js, stage 3d).
// Called by src/app/events.js in the original order; returns CONTINUE when nothing stopped.
import { appState } from './state.js';
import { go, render, renderPreservingFocus, restoreSelectionFocus } from './render.js';
import { CONTINUE } from './events.js';
export function handleTeacherClick(button, action) {
  if (action === 'select-record') {
    appState.teacherSelected = button.dataset.id;
    render();
    restoreSelectionFocus(action, button);
  }
  if (action === 'teacher-dashboard-home' && appState.session.role === 'teacher') {
    appState.teacherSelected = '';
    appState.teacherDashboard.studentId = '';
    go('/teacher/overview');
    return;
  }
  if (
    action === 'teacher-select-student' &&
    appState.session.role === 'teacher' &&
    appState.repository?.students.some(student => student.id === button.dataset.studentId)
  ) {
    appState.teacherSelected = '';
    appState.teacherDashboard.studentId = button.dataset.studentId;
    go('/teacher/student/' + encodeURIComponent(button.dataset.studentId));
    return;
  }
  return CONTINUE;
}
export function handleTeacherChange(target) {
  if (target.id === 'teacher-filter') {
    appState.teacherFilter = target.value;
    render();
  }
  if (
    appState.session.role === 'teacher' &&
    target.id === 'teacher-period' &&
    ['day', 'week', 'month'].includes(target.value)
  ) {
    appState.teacherDashboard.period = target.value;
    appState.teacherSelected = '';
    renderPreservingFocus();
  }
  if (appState.session.role === 'teacher' && target.id === 'teacher-date') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(target.value)) {
      appState.teacherDashboard.anchor = target.value;
      appState.teacherSelected = '';
    }
    renderPreservingFocus();
  }
  return CONTINUE;
}
