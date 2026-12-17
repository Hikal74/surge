const pick = (v) => (document.querySelector(`input[value=${v}]`).checked = true);
window.surgeDesktop.server().then((s) => {
  if (s) {
    pick('remote');
    document.getElementById('url').value = s;
  } else pick('local');
});
document.getElementById('url').addEventListener('focus', () => pick('remote'));
document.getElementById('save').addEventListener('click', async () => {
  const remote = document.querySelector('input[value=remote]').checked;
  const res = await window.surgeDesktop.setServer(remote ? document.getElementById('url').value.trim() : null);
  if (res !== true) document.getElementById('err').textContent = res;
});
