const pick = (v) => (document.querySelector(`input[value=${v}]`).checked = true);
const devices = document.getElementById('devices');
const sync = () => (devices.disabled = document.querySelector('input[value=remote]').checked);
window.surgeDesktop.server().then((s) => {
  if (s?.server) {
    pick('remote');
    document.getElementById('url').value = s.server;
  } else pick('local');
  devices.checked = !!s?.devices;
  sync();
});
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', sync));
document.getElementById('url').addEventListener('focus', () => (pick('remote'), sync()));
document.getElementById('save').addEventListener('click', async () => {
  const remote = document.querySelector('input[value=remote]').checked;
  const res = await window.surgeDesktop.setServer(remote ? document.getElementById('url').value.trim() : null, !remote && devices.checked);
  if (res !== true) document.getElementById('err').textContent = res;
});
