/**
 * The Identify Displays overlay. Reads its number from the query string and
 * does nothing else — no native APIs, no permissions, no timers. The native
 * side destroys the window after about two seconds.
 */
const params = new URLSearchParams(window.location.search);
const number = params.get('n') ?? '?';
if (params.get('overlay') === '1') document.documentElement.classList.add('overlay');
const element = document.getElementById('number');
if (element) {
  element.textContent = number;
  element.setAttribute('aria-label', `Display ${number}`);
}
