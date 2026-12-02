// Welcome window: the first choices (language, size, theme, when it appears, start with Windows).
(async () => {
  const $ = (id) => document.getElementById(id);
  const { strings: initial, choices } = await window.welcome.init();
  let strings = initial;

  function translate() {
    document.documentElement.lang = choices.lang;
    for (const el of document.querySelectorAll('[data-t]')) el.textContent = strings[el.dataset.t] ?? '';
  }

  // Radio groups: buttons with role="radio" inside [data-key]
  function paint(group) {
    for (const b of group.querySelectorAll('[role="radio"]')) {
      const on = b.dataset.value === choices[group.dataset.key];
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  for (const group of document.querySelectorAll('[role="radiogroup"]')) {
    paint(group);
    const buttons = [...group.querySelectorAll('[role="radio"]')];
    group.addEventListener('click', async (e) => {
      const b = e.target.closest('[role="radio"]');
      if (!b) return;
      choices[group.dataset.key] = b.dataset.value;
      paint(group);
      if (group.dataset.key === 'lang') {
        strings = await window.welcome.strings(b.dataset.value);
        translate();
      }
    });
    // Arrow keys move between the options of a group
    group.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const i = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
      const next = buttons[(i + step + buttons.length) % buttons.length];
      next.focus();
      next.click();
    });
  }

  for (const input of document.querySelectorAll('input[type="checkbox"][data-key]')) {
    input.checked = !!choices[input.dataset.key];
    input.addEventListener('change', () => {
      choices[input.dataset.key] = input.checked;
    });
  }

  translate();

  $('start').addEventListener('click', async () => {
    await window.welcome.finish({ ...choices });
    const key = { playing: 'wDonePlaying', media: 'wDoneMedia', always: 'wDoneAlways' }[choices.appear];
    $('doneAppear').textContent = strings[key];
    $('setup').hidden = true;
    $('done').hidden = false;
    window.scrollTo(0, 0);
    $('close').focus();
  });
  $('close').addEventListener('click', () => window.welcome.close());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('done').hidden) window.welcome.close();
  });
})();
