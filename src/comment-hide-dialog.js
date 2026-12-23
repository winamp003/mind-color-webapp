// A small confirmation before a teacher hides their own comment (user decision C1). The dialog lives
// outside #app, so a page redraw (app.innerHTML) cannot remove it while it is open. Its text is
// fixed; no record or comment content is placed in it. Escape and 취소 both answer "no".
const ID = 'comment-hide-dialog';
export const HIDE_QUESTION = '이 소통을 가릴까요?';
export const HIDE_DETAIL = '학생 화면에서 사라져요. 내용은 고칠 수 없어요.';

function dialog() {
  let element = document.getElementById(ID);
  if (element) return element;
  element = document.createElement('dialog');
  element.id = ID;
  element.className = 'comment-hide-dialog';
  element.setAttribute('aria-labelledby', ID + '-title');
  element.setAttribute('aria-describedby', ID + '-detail');
  const title = document.createElement('h2');
  title.id = ID + '-title';
  title.textContent = HIDE_QUESTION;
  const detail = document.createElement('p');
  detail.id = ID + '-detail';
  detail.textContent = HIDE_DETAIL;
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'button secondary';
  cancel.value = 'cancel';
  cancel.textContent = '취소';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'button primary';
  confirm.value = 'hide';
  confirm.textContent = '가리기';
  actions.append(cancel, confirm);
  element.append(title, detail, actions);
  for (const button of [cancel, confirm])
    button.addEventListener('click', () => element.close(button.value));
  document.body.append(element);
  return element;
}

// Resolves true only when 가리기 was pressed. Focus returns to where it was.
export function askHideComment() {
  if (typeof document === 'undefined') return Promise.resolve(false);
  const element = dialog();
  if (element.open) return Promise.resolve(false);
  const previous = document.activeElement;
  element.returnValue = '';
  return new Promise(resolve => {
    element.addEventListener(
      'close',
      () => {
        if (previous?.isConnected) previous.focus({ preventScroll: true });
        resolve(element.returnValue === 'hide');
      },
      { once: true },
    );
    element.showModal();
    element.querySelector('button[value="cancel"]')?.focus();
  });
}
