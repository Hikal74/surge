const WORDS = {
  ru: {
    'Data and devices': 'Данные и устройства',
    'Where your data lives': 'Где хранятся ваши данные',
    'Surge can keep everything on this computer, or connect to a Surge server your team shares.': 'Surge может хранить всё на этом компьютере или подключаться к общему серверу Surge вашей команды.',
    'This computer': 'Этот компьютер',
    'Works offline. Data stays in your user folder.': 'Работает без интернета. Данные остаются в вашей папке пользователя.',
    'A Surge server': 'Сервер Surge',
    'Same data as the website. Use the https address.': 'Те же данные, что и на сайте. Укажите адрес https.',
    Devices: 'Устройства',
    "Sensors, counters and other gadgets on your Wi-Fi can send numbers to your metrics. Only keys made for sending numbers work, and they can't read anything.": 'Датчики, счётчики и другие устройства в вашем Wi-Fi могут отправлять цифры в метрики. Работают только ключи для отправки цифр, и они ничего не могут читать.',
    'Let devices on my network send numbers': 'Разрешить устройствам в моей сети отправлять цифры',
    'Opens port 47220 on this computer while Surge runs. Off by default.': 'Открывает порт 47220 на этом компьютере, пока работает Surge. По умолчанию выключено.',
    'Save and restart': 'Сохранить и перезапустить',
  },
  kk: {
    'Data and devices': 'Деректер және құрылғылар',
    'Where your data lives': 'Деректеріңіз қайда сақталады',
    'Surge can keep everything on this computer, or connect to a Surge server your team shares.': 'Surge бәрін осы компьютерде сақтай алады немесе командаңыздың ортақ Surge серверіне қосыла алады.',
    'This computer': 'Осы компьютер',
    'Works offline. Data stays in your user folder.': 'Интернетсіз жұмыс істейді. Деректер пайдаланушы қалтаңызда қалады.',
    'A Surge server': 'Surge сервері',
    'Same data as the website. Use the https address.': 'Сайттағы деректермен бірдей. https мекенжайын көрсетіңіз.',
    Devices: 'Құрылғылар',
    "Sensors, counters and other gadgets on your Wi-Fi can send numbers to your metrics. Only keys made for sending numbers work, and they can't read anything.": 'Wi-Fi желіңіздегі датчиктер, есептегіштер және басқа құрылғылар метрикаларға сандар жібере алады. Тек сан жіберуге арналған кілттер жұмыс істейді, олар ештеңе оқи алмайды.',
    'Let devices on my network send numbers': 'Желімдегі құрылғыларға сандар жіберуге рұқсат беру',
    'Opens port 47220 on this computer while Surge runs. Off by default.': 'Surge жұмыс істеп тұрғанда осы компьютерде 47220 портын ашады. Әдепкіде өшірулі.',
    'Save and restart': 'Сақтау және қайта іске қосу',
  },
};
const pick = (v) => (document.querySelector(`input[value=${v}]`).checked = true);
const devices = document.getElementById('devices');
const sync = () => (devices.disabled = document.querySelector('input[value=remote]').checked);
window.surgeDesktop.server().then((s) => {
  const w = WORDS[s?.lang];
  if (w) {
    document.documentElement.lang = s.lang;
    document.title = w[document.title] ?? document.title;
    document.querySelectorAll('h1, p, b, span, button').forEach((el) => {
      if (el.children.length === 0 && w[el.textContent.trim()]) el.textContent = w[el.textContent.trim()];
    });
  }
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
