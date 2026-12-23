/*
  Whether the page is one you have to get past before there is anything to see.

  A password box alone is not enough: a settings page has them for changing the
  password, and a profile page keeps one in a hidden "delete account" dialog.
  A sign-in form has one, on show, and not for choosing a new password. A URL
  that says so counts too.

  An "email input + submit button" rule was tempting, but it matches the
  newsletter signup in half the footers you would want to review.

  Runs in the page, so it uses nothing from outside itself. overlay.js keeps a
  copy, held to this one by a test.
*/
export function looksLikeSignIn() {
  const signsIn = (box) =>
    box.getClientRects().length > 0 &&
    getComputedStyle(box).visibility !== 'hidden' &&
    box.autocomplete !== 'new-password' &&
    (box.form ?? document).querySelectorAll('input[type=password]').length === 1;
  if ([...document.querySelectorAll('input[type=password]')].some(signsIn)) return true;
  return /(^|\/)(sign-?in|log-?in|auth|sso|oauth)(\/|$)/i.test(location.pathname);
}
