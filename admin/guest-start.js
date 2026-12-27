// Ours, not part of the CMS. The build adds it to index.html only when FORM_GUEST is true, see scripts/build.mjs.
// It puts a link to guest.html under the sign in button. It reads no storage and changes nothing the CMS made.
{
  const link = document.createElement('div');
  link.id = 'guest-start';
  link.style.cssText = 'display: flex; flex-direction: column; align-items: center; gap: 12px; max-width: 320px; text-align: center';
  const go = document.createElement('a');
  go.href = 'guest.html';
  go.style.cssText =
    'box-sizing: border-box; width: 320px; padding: 6px 16px; border: 1px solid currentcolor; border-radius: 16px; color: inherit; line-height: 20px; text-decoration: none; font-weight: 600';
  const note = document.createElement('span');
  link.append(go, note);
  // The CMS opens a link to another page in a new tab, and it decides so when the mouse goes down.
  link.addEventListener('mousedown', (event) => event.stopPropagation());

  const show = () => {
    // Only the sign in screen has this. While a sign in runs, it has no button.
    const buttons = document.querySelector('.container.app-frame > .inner > .buttons');
    if (!buttons?.querySelector('button')) {
      if (link.isConnected) link.remove();
      return;
    }
    const texts = window.guestTexts();
    if (go.textContent !== texts.go) {
      link.lang = texts.lang;
      link.dir = texts.dir;
      go.textContent = texts.go;
      note.textContent = texts.go_note;
    }
    if (link.previousElementSibling !== buttons) buttons.after(link);
  };
  new MutationObserver(show).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['lang'] });
  show();
}
