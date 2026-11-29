(() => {
  const search = document.querySelector('[data-doc-search]');
  if (!search) return;
  const input = search.querySelector('input');
  const status = document.querySelector('[data-doc-status]');
  const picks = document.querySelector('[data-doc-picks]');
  const groups = [...document.querySelectorAll('[data-doc-group]')];
  const topics = [...document.querySelectorAll('[data-doc-item]')].map((link) => {
    const article = document.getElementById(link.hash.slice(1));
    return { link, words: (link.textContent + ' ' + (article?.textContent ?? '')).toLowerCase() };
  });
  search.hidden = false;

  function filter() {
    const query = input.value.trim().toLowerCase();
    const words = query.split(/\s+/);
    let matches = 0;
    for (const { link, words: text } of topics) {
      const visible = !query || words.every((word) => text.includes(word));
      link.hidden = !visible;
      if (visible) matches++;
    }
    for (const group of groups) group.hidden = !group.querySelector('[data-doc-item]:not([hidden])');
    picks.hidden = Boolean(query);
    status.textContent = query ? (matches ? `${matches} matching topic${matches === 1 ? '' : 's'}.` : 'No matching topics.') : '';
    status.hidden = !query;
  }
  input.addEventListener('input', filter);
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !input.value) return;
    event.preventDefault();
    input.value = '';
    filter();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    input.focus();
  });
  filter();
})();
