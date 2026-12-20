/* Finestra della guida: nessun framework. Tutti i testi dei dati esterni (nomi di agenzie) entrano con textContent. */
const $ = (id) => document.getElementById(id);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

let current = null;

async function act(name, arg) {
  try {
    current = await window.hq.action(name, arg);
    render(current);
  } catch (e) {
    $('banner').hidden = false;
    $('banner').textContent = e?.message ?? String(e);
  }
}

function claudeView(s) {
  const c = s.claude;
  const text = $('claude-text');
  const help = $('claude-help');
  const install = $('claude-install');
  help.hidden = true;
  install.hidden = true;
  text.className = 'muted';
  if (!c) {
    text.textContent = 'Controllo in corso…';
    return false;
  }
  text.textContent = c.message;
  if (c.state === 'ok') {
    text.className = 'ok';
    return true;
  }
  text.className = c.state === 'not_logged_in' ? 'warn' : 'bad';
  help.hidden = false;
  if (c.state === 'not_logged_in') {
    help.textContent =
      'Premi il tasto Start di Windows, scrivi "PowerShell" e aprilo. Scrivi claude, premi Invio e segui le istruzioni per accedere con il tuo account Claude. Poi torna qui e premi "Controlla di nuovo".';
  } else if (c.state === 'too_old') {
    help.textContent =
      'Apri PowerShell (Start, "PowerShell"), scrivi claude update e premi Invio. Poi torna qui e premi "Controlla di nuovo".';
  } else {
    install.hidden = false;
    help.textContent =
      'HQ Lab non installa Claude Code al posto tuo. Apri la pagina ufficiale, segui i passi per Windows, poi torna qui e premi "Controlla di nuovo".';
  }
  return false;
}

function agencyRow(a, withDrive) {
  const li = el('li');
  const left = el('span');
  left.appendChild(el('span', a.name, 'name'));
  left.appendChild(el('span', a.role, 'role'));
  li.appendChild(left);
  if (!withDrive) {
    const label = el('label', a.enabled ? 'Abilitata' : 'Non abilitata');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = a.enabled;
    box.disabled = current.busy !== null;
    box.addEventListener('change', () => act('set-agency', { id: a.id, enabled: box.checked }));
    label.prepend(box, ' ');
    li.appendChild(label);
    return li;
  }
  const right = el('span');
  right.appendChild(
    el(
      'span',
      a.driveConnected ? 'Drive collegato ' : 'Drive non collegato ',
      a.driveConnected ? 'ok small' : 'warn small',
    ),
  );
  const btn = el('button', a.driveConnected ? 'Ricollega' : 'Collega Drive', 'secondary');
  btn.disabled = current.busy !== null;
  btn.addEventListener('click', () => act('connect-drive', a.id));
  right.appendChild(btn);
  if (a.driveConnected) {
    const off = el('button', 'Scollega', 'secondary');
    off.disabled = current.busy !== null;
    off.addEventListener('click', () => act('disconnect-drive', a.id));
    right.appendChild(off);
  }
  li.appendChild(right);
  return li;
}

function render(s) {
  current = s;
  const busy = s.busy !== null;
  const banner = $('banner');
  banner.hidden = !s.error && s.configured;
  banner.textContent = s.configured
    ? s.error || ''
    : "L'installer non ha la configurazione: scarica di nuovo HQ Lab Computer dalla pagina indicata dal tuo Capo.";

  const claudeOk = claudeView(s);
  $('step-claude').className = claudeOk ? 'card done' : 'card';
  $('claude-recheck').disabled = busy;

  const loggedIn = s.user !== null;
  $('login-text').textContent = loggedIn
    ? `Collegato come ${s.user.email || s.user.userId}.`
    : s.busy === 'login'
      ? 'Si è aperto il browser: scegli il tuo account Google e torna qui.'
      : 'Non sei ancora collegato. Si apre il browser per entrare con Google.';
  $('login-text').className = loggedIn ? 'ok' : 'muted';
  $('login').hidden = loggedIn;
  $('login').disabled = busy || !s.configured;
  $('logout').hidden = !loggedIn;
  $('logout').disabled = busy;
  $('step-login').className = loggedIn ? 'card done' : 'card';

  const agencies = $('agencies');
  const drives = $('drives');
  agencies.replaceChildren();
  drives.replaceChildren();
  const enabled = s.agencies.filter((a) => a.enabled);
  for (const a of s.agencies) agencies.appendChild(agencyRow(a, false));
  for (const a of enabled) drives.appendChild(agencyRow(a, true));
  $('agencies-empty').hidden = !loggedIn || s.agencies.length > 0;
  $('drives-empty').hidden = !loggedIn || enabled.length > 0;
  $('step-agencies').className = enabled.length > 0 ? 'card done' : 'card';
  $('step-drive').className =
    enabled.length > 0 && enabled.every((a) => a.driveConnected) ? 'card done' : 'card';

  $('autostart').checked = s.autostart;
  $('open-web').disabled = !s.appUrl;
  $('status').textContent = s.running
    ? 'Il computer sta lavorando per le agenzie abilitate.'
    : loggedIn
      ? "Il computer è fermo finché non abiliti almeno un'agenzia."
      : '';
}

$('claude-recheck').addEventListener('click', () => act('check-claude'));
$('claude-install').addEventListener('click', () => act('open-install'));
$('login').addEventListener('click', () => act('login'));
$('logout').addEventListener('click', () => act('logout'));
$('autostart').addEventListener('change', (e) => act('set-autostart', e.target.checked));
$('open-web').addEventListener('click', () => act('open-web'));
$('finish').addEventListener('click', async () => {
  await act('finish');
  window.close();
});

window.hq.onState(render);
window.hq.state().then(render);
