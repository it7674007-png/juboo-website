// La page Abonnement : choisir, se connecter avec Google, payer avec Wave ou Orange Money.
//
// Rien de secret ici. La clé ci-dessous est la clé PUBLIQUE de Supabase, faite pour être vue. Le prix
// affiché est refait par le serveur, et seul le serveur sait si un paiement est arrivé.
const API = 'https://avlqgesqdoryhoxipnhp.supabase.co';
const CLE_PUBLIQUE = 'sb_publishable_Z_fopAd_wiiehTjjkNVQkQ_xGCxYTWf';
const WHATSAPP = '221775543487';

const FORFAITS = {
  boutique: { nom: 'Boutique', prix: 1000, d: '30 clients qui doivent, 500 ventes par mois, 2 mois de bilans. Vos paiements Wave sont lus à voix haute.' },
  boutique_plus: { nom: 'Boutique Plus', prix: 2500, d: '200 clients qui doivent, 5 000 ventes par mois, 12 mois de bilans. Vos paiements Wave se notent tout seuls.' },
};
const MOYENS = { wave: 'Wave', orange: 'Orange Money' };
const MAX = 60;
const page = document.getElementById('page');

// --- Les prix (les mêmes que prix_abonnement dans la base) --------------------------------------------
const reduction = (n) => (n >= 12 ? 15 : n >= 6 ? 10 : n >= 3 ? 5 : 0);
const plein = () => FORFAITS[choix.forfait].prix * choix.mois;
const total = () => (plein() * (100 - reduction(choix.mois))) / 100;
const francs = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, '\u202f') + '\u00a0F';
const jour = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const sur = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Jusqu'à quand il sera payé : à la suite de ce qui reste, comme le fait le serveur. */
function finPrevue() {
  const reste = abonnements.filter((a) => a.forfait === choix.forfait || a.forfait === 'boutique_plus').map((a) => +new Date(a.fin));
  const d = new Date(Math.max(Date.now(), ...reste)), j = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + choix.mois);
  d.setDate(Math.min(j, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return jour(d);
}

// --- Ce que la page retient sur ce téléphone ------------------------------------------------------------
const memoire = {
  lire(k) { try { return JSON.parse(localStorage.getItem('juboo.' + k)); } catch { return null; } },
  garder(k, v) { try { v === null ? localStorage.removeItem('juboo.' + k) : localStorage.setItem('juboo.' + k, JSON.stringify(v)); } catch { /* navigation privée */ } },
};
const choix = { forfait: 'boutique', mois: 6, moyen: 'wave' };
{
  const c = memoire.lire('choix');
  if (c && FORFAITS[c.forfait]) choix.forfait = c.forfait;
  if (c && Number.isInteger(c.mois) && c.mois >= 1 && c.mois <= MAX) choix.mois = c.mois;
  if (c && MOYENS[c.moyen]) choix.moyen = c.moyen;
}
let session = memoire.lire('session');
let abonnements = [];
let ouverts = null; // { wave, orange }, dès que le serveur a répondu
let ecran = 'choix';
let message = '';
let occupe = false;
let orange = null;
let commande = null;
let tour = 0;
let seulConnexion = false; // abonnement.html?connexion : se connecter sans rien acheter
let prevu = memoire.lire('pour'); // l'adresse du compte de Juboo, donnée par le lien de l'e-mail

// --- Le compte Google, par Supabase ------------------------------------------------------------------------
const b64 = (o) => btoa(String.fromCharCode(...o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

async function seConnecter() {
  const secret = b64(crypto.getRandomValues(new Uint8Array(32)));
  const empreinte = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))));
  memoire.garder('secret', secret);
  const q = new URLSearchParams({ provider: 'google', redirect_to: location.origin + location.pathname, code_challenge: empreinte, code_challenge_method: 's256' });
  if (prevu) q.set('login_hint', prevu);
  location.assign(`${API}/auth/v1/authorize?${q}`);
}

async function ouvrirSession(type, corps) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=${type}`, {
    method: 'POST', headers: { apikey: CLE_PUBLIQUE, 'Content-Type': 'application/json' }, body: JSON.stringify(corps),
  });
  if (!r.ok) { if (r.status < 500) oublier(); throw new Error('connexion'); }
  const s = await r.json();
  session = { jeton: s.access_token, suite: s.refresh_token, fin: Date.now() + s.expires_in * 1000, mail: s.user?.email ?? '' };
  memoire.garder('session', session);
}

function oublier() { session = null; abonnements = []; memoire.garder('session', null); }

async function jeton() {
  if (!session) throw new Error('connexion');
  if (session.fin < Date.now() + 60_000) await ouvrirSession('refresh_token', { refresh_token: session.suite });
  return session.jeton;
}

function seDeconnecter() {
  if (session) fetch(`${API}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: CLE_PUBLIQUE, Authorization: 'Bearer ' + session.jeton } }).catch(() => {});
  oublier();
}

// --- Le serveur ------------------------------------------------------------------------------------------------
async function serveur(demande, connecte = true) {
  const entetes = { apikey: CLE_PUBLIQUE, 'Content-Type': 'application/json' };
  if (connecte) entetes.Authorization = 'Bearer ' + (await jeton());
  const r = await fetch(`${API}/functions/v1/abonnement`, { method: 'POST', headers: entetes, body: JSON.stringify(demande) });
  const c = await r.json().catch(() => ({}));
  if (r.ok) return c;
  if (r.status === 401) oublier();
  throw new Error(c.erreur ?? 'serveur');
}

async function lireAbonnements() {
  const r = await fetch(`${API}/rest/v1/abonnements?select=forfait,fin`, { headers: { apikey: CLE_PUBLIQUE, Authorization: 'Bearer ' + (await jeton()) } });
  if (r.ok) abonnements = (await r.json()).filter((a) => FORFAITS[a.forfait] && +new Date(a.fin) > Date.now());
}

const ERREURS = {
  connexion: 'Connectez-vous avec Google pour continuer.',
  ferme: 'Ce moyen de paiement n\'est pas encore ouvert.',
  trop: 'Vous avez essayé trop de fois. Réessayez dans une heure.',
  paiement: 'Le paiement n\'a pas pu s\'ouvrir. Rien n\'a été payé. Réessayez.',
};
const direErreur = (e) => ERREURS[e.message] ?? 'Pas de réponse. Vérifiez votre connexion internet et réessayez.';

async function payer() {
  const r = await serveur({ action: 'payer', forfait: choix.forfait, mois: choix.mois, moyen: choix.moyen });
  commande = r.commande;
  if (r.lien) { location.assign(r.lien); return; }
  orange = r;
  aller('orange');
  suivre(120);
}

/** Demande au serveur si la commande est payée, jusqu'à la réponse. */
async function suivre(fois) {
  const moi = ++tour, laquelle = commande;
  for (let i = 0; i < fois; i++) {
    if (!document.hidden) {
      try {
        const etat = (await serveur({ action: 'verifier', commande: laquelle })).commandes[laquelle];
        if (moi !== tour) return;
        if (etat === 'payee') { await lireAbonnements().catch(() => {}); return aller('fini'); }
        if (etat === 'a_verifier') return aller('main');
      } catch (e) {
        if (moi !== tour) return;
        if (e.message === 'connexion') return aller('reconnecter');
      }
    }
    await new Promise((f) => setTimeout(f, i < 10 ? 3000 : 6000));
    if (moi !== tour) return;
  }
  aller('attente');
}

const surTelephone = /Android/.test(navigator.userAgent);

// --- Les écrans ----------------------------------------------------------------------------------------------------
const djou = (nom, alt) => `<img src="assets/guide/${nom}.webp" alt="${alt}">`;
const whatsapp = (texte, titre) => `<a class="btn wa" href="https://wa.me/${WHATSAPP}?text=${encodeURIComponent(texte)}" rel="noopener">${titre}</a>`;
const alerte = () => (message ? `<p class="erreur" role="alert">${sur(message)}</p>` : '');
const compte = () => (session ? `<p class="compte">Connecté : ${sur(session.mail)} <button class="lien" data-a="sortir">Changer de compte</button></p>` : '');
/** Payer avec un autre compte que celui de Juboo : l'abonnement resterait introuvable dans l'application. */
const autreCompte = () => (session && prevu && session.mail.toLowerCase() !== prevu.toLowerCase() ? `<p class="erreur" role="alert">Dans Juboo, votre compte est <b>${sur(prevu)}</b>. Ici, vous êtes connecté avec <b>${sur(session.mail)}</b>. <button class="lien" data-a="google">Prendre le compte de Juboo</button></p>` : '');
const recap = () => `<dl class="lignes"><div><dt>Forfait</dt><dd>${FORFAITS[choix.forfait].nom}</dd></div><div><dt>Durée</dt><dd>${choix.mois} mois</dd></div><div><dt>Valable jusqu'au</dt><dd>${finPrevue()}</dd></div><div><dt>À payer</dt><dd>${francs(total())}</dd></div></dl>`;
const etatActuel = () => abonnements.map((a) => `<p class="actuel"><b>${FORFAITS[a.forfait].nom}</b> est payé jusqu'au ${jour(a.fin)}.</p>`).join('');
const conseil = () => { for (const [a, b] of [[3, 5], [6, 10], [12, 15]]) if (choix.mois < a) return `À partir de ${a} mois, vous payez ${b}\u00a0% de moins.`; return 'Vous avez la plus grande réduction.'; };

function boutonsPayer() {
  if (ouverts && !ouverts.wave && !ouverts.orange) {
    return `<p class="aide" style="margin:0 0 10px">Le paiement en ligne ouvre bientôt. En attendant, écrivez-nous.</p>`
      + whatsapp(`Bonjour, je veux l'abonnement ${FORFAITS[choix.forfait].nom} pour ${choix.mois} mois (${total()} F).`, 'Demander sur WhatsApp');
  }
  const b = (m, classe) => `<button class="btn ${classe}" data-moyen="${m}" ${occupe || !ouverts?.[m] ? 'disabled' : ''}><span><small>${ouverts && !ouverts[m] ? 'Bientôt' : 'Payer avec'}</small>${MOYENS[m]}</span></button>`;
  return `<div class="moyens">${b('wave', 'wave')}${b('orange', 'om')}</div>`;
}

const ecrans = {
  choix: () => `<h1>Choisissez votre forfait</h1><p class="sous">Sans engagement : rien n'est prélevé tout seul.</p>${alerte()}${etatActuel()}
    ${Object.entries(FORFAITS).map(([k, g]) => `<button class="gamme" data-forfait="${k}" aria-pressed="${choix.forfait === k}"><span class="l"><b>${g.nom}</b><span class="p">${francs(g.prix)} <small>par mois</small></span></span><span class="d">${g.d}</span></button>`).join('')}
    <h2>Pour combien de mois ?</h2>
    <div class="pas"><button data-pas="-1" aria-label="Un mois de moins" ${choix.mois < 2 ? 'disabled' : ''}>−</button><output>${choix.mois} mois</output><button data-pas="1" aria-label="Un mois de plus" ${choix.mois >= MAX ? 'disabled' : ''}>+</button></div>
    <div class="vite">${[1, 3, 6, 12].map((n) => `<button data-mois="${n}" aria-pressed="${choix.mois === n}">${n} mois${reduction(n) ? `<small>−${reduction(n)}\u00a0%</small>` : ''}</button>`).join('')}</div>
    <p class="aide">${conseil()}</p>${compte()}
    <div class="pied"><div class="total"><small>Jusqu'au ${finPrevue()}${reduction(choix.mois) ? `<br><b class="eco">Vous économisez ${francs(plein() - total())}</b>` : ''}</small><span>${reduction(choix.mois) ? `<s>${francs(plein())}</s>` : ''}<strong>${francs(total())}</strong></span></div>${boutonsPayer()}</div>`,

  compte: () => `<button class="lien" data-a="choix">‹ Retour</button><h1>À qui est cet abonnement ?</h1><p class="sous">${prevu ? `Prenez <b>${sur(prevu)}</b>, le compte de votre Juboo : c'est lui qui retrouve votre abonnement.` : 'Prenez le même compte Google dans Juboo : c\'est lui qui retrouve votre abonnement, même sur un nouveau téléphone.'}</p>${alerte()}${seulConnexion ? '' : recap()}
    <button class="btn google" data-a="google" ${occupe ? 'disabled' : ''}>Continuer avec Google</button><p class="aide">${seulConnexion ? '' : `Vous paierez ensuite avec ${MOYENS[choix.moyen]}. `}Nous gardons le nom, l'adresse et la photo de ce compte, et vos achats. <a href="privacy.html">Confidentialité</a></p>`,

  payer: () => `<button class="lien" data-a="choix">‹ Retour</button><h1>Tout est bon ?</h1>${alerte()}${autreCompte()}${recap()}
    <button class="btn ${choix.moyen === 'wave' ? 'wave' : 'om'}" data-a="payer" ${occupe ? 'disabled' : ''}>${occupe ? 'Un instant…' : `Payer avec ${MOYENS[choix.moyen]}`}</button>${compte()}`,

  orange: () => `<h1>Payez ${francs(orange.montant)} avec Orange Money</h1><p class="sous">Ouvrez votre application, validez, puis revenez ici.</p>
    ${orange.maxit ? `<a class="btn om" href="${sur(orange.maxit)}">Ouvrir Max it</a>` : ''}
    ${orange.om ? `<a class="btn om" style="margin-top:10px" href="${sur(orange.om)}">Ouvrir Orange Money</a>` : ''}
    ${orange.image ? `<div class="centre"><p class="aide">Ou scannez ce code avec un autre téléphone :</p><img style="width:220px" src="data:image/png;base64,${sur(orange.image)}" alt="Code à scanner avec Orange Money"></div>` : ''}
    <p class="aide centre" role="status">On attend votre paiement…</p><button class="lien" data-a="choix">Annuler</button>`,

  verification: () => `<div class="centre">${djou('attend', 'Djou attend')}<h1>On vérifie votre paiement…</h1><p class="sous" role="status">Cela prend quelques secondes.</p></div>`,

  fini: () => `<div class="centre">${djou('fete', 'Djou fait la fête')}<h1>C'est payé, merci !</h1>${etatActuel()}${surTelephone ? `<a class="btn suite" href="juboo://ouvrir">Ouvrir Juboo</a><p class="aide">Vous pouvez aussi fermer cette page : Juboo trouvera votre abonnement à sa prochaine ouverture.</p>` : `<p class="sous">Ouvrez Juboo sur votre téléphone : il trouvera votre abonnement tout seul.</p>`}<p class="aide">Dans Juboo, le compte doit être le même${session ? ` : <b>${sur(session.mail)}</b>` : ''}.</p><button class="lien" data-a="choix">Ajouter des mois</button></div>`,

  attente: () => `<div class="centre">${djou('attend', 'Djou attend')}<h1>Le paiement n'est pas encore confirmé</h1><p class="sous">Si vous avez payé, ne payez pas une deuxième fois. La confirmation peut prendre un moment.</p><button class="btn suite" data-a="revoir">Vérifier encore</button><p></p>${aide()}<button class="lien" data-a="choix">Je n'ai pas payé</button></div>`,

  main: () => `<div class="centre">${djou('attend', 'Djou attend')}<h1>On regarde votre paiement</h1><p class="sous">Il est bien arrivé, mais quelque chose ne correspond pas. Écrivez-nous, on règle ça avec vous.</p>${aide()}</div>`,

  reconnecter: () => `<div class="centre">${djou('explique', 'Djou explique')}<h1>Connectez-vous pour voir votre paiement</h1><p class="sous">Prenez le compte Google choisi avant de payer. Si vous avez payé, l'abonnement est à ce compte.</p><button class="btn google" data-a="google">Continuer avec Google</button></div>`,
};
function aide() { return whatsapp(`Bonjour, j'ai payé mon abonnement Juboo. Commande ${commande ?? ''}`, 'Nous écrire sur WhatsApp'); }

function dessiner() {
  const f = document.activeElement, repere = f && page.contains(f) ? ['data-forfait', 'data-pas', 'data-mois', 'data-moyen', 'data-a'].map((a) => (f.hasAttribute(a) ? `[${a}="${f.getAttribute(a)}"]` : '')).join('') : '';
  page.className = ecran === 'choix' ? 'barre' : '';
  page.innerHTML = ecrans[ecran]();
  if (repere) page.querySelector(repere)?.focus({ preventScroll: true });
}
function aller(e, m = '') { ecran = e; message = m; occupe = false; dessiner(); scrollTo(0, 0); }

async function faire(travail) {
  if (occupe) return;
  occupe = true; message = ''; dessiner();
  try { await travail(); } catch (e) {
    occupe = false;
    if (e.message === 'connexion') aller('compte', ERREURS.connexion); else { message = direErreur(e); dessiner(); }
  }
}

page.addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b || b.disabled) return;
  const { forfait, pas, mois, moyen, a } = b.dataset;
  if (forfait) choix.forfait = forfait;
  if (pas) choix.mois = Math.max(1, Math.min(MAX, choix.mois + Number(pas)));
  if (mois) choix.mois = Number(mois);
  if (moyen) choix.moyen = moyen;
  if (forfait || pas || mois || moyen) memoire.garder('choix', choix);
  if (moyen) seulConnexion = false;
  if (moyen) return aller(session ? 'payer' : 'compte');
  if (a === 'choix') { tour++; return aller('choix'); }
  if (a === 'google') { if (ecran === 'compte' || ecran === 'payer') memoire.garder('suite', seulConnexion ? 'choix' : 'payer'); return faire(seConnecter); }
  if (a === 'payer') return faire(payer);
  if (a === 'revoir') { aller('verification'); return suivre(8); }
  if (a === 'sortir') { seDeconnecter(); return aller('choix'); }
  dessiner();
});

// Revenir de Wave avec le bouton retour rouvre parfois la page telle quelle, bouton éteint.
addEventListener('pageshow', (e) => { if (e.persisted) { occupe = false; dessiner(); } });

// --- L'arrivée sur la page ----------------------------------------------------------------------------------------------
(async () => {
  const q = new URLSearchParams(location.search);
  const pour = /^#pour=([\w-]{4,400})$/.exec(location.hash)?.[1];
  if (pour) {
    try {
      const a = new TextDecoder().decode(Uint8Array.from(atob(pour.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)));
      if (/^[^\s@<>]+@[^\s@<>]+$/.test(a)) { prevu = a; memoire.garder('pour', a); }
    } catch { /* lien abîmé : on fait sans */ }
  }
  history.replaceState(null, '', location.pathname);
  const recue = q.get('commande');
  if (/^[0-9a-f-]{36}$/.test(recue ?? '')) { commande = recue; memoire.garder('commande', recue); }
  dessiner();
  serveur({ action: 'moyens' }, false).then((m) => { ouverts = m; }, () => { ouverts = { wave: true, orange: true }; }).then(() => { if (ecran === 'choix') dessiner(); });

  if (q.get('code')) {
    const secret = memoire.lire('secret'); memoire.garder('secret', null);
    try { await ouvrirSession('pkce', { auth_code: q.get('code'), code_verifier: secret ?? '' }); } catch { return aller('compte', 'La connexion avec Google n\'a pas marché. Réessayez.'); }
    const suite = memoire.lire('suite'); memoire.garder('suite', null);
    commande = memoire.lire('commande');
    await lireAbonnements().catch(() => {});
    if (commande && !suite) { memoire.garder('commande', null); aller('verification'); return suivre(8); }
    return aller(suite === 'payer' ? 'payer' : 'choix');
  }
  if (q.has('connexion') && !session) { seulConnexion = true; return aller('compte'); }
  if (q.get('error')) return aller('compte', 'La connexion avec Google a été annulée.');
  if (recue) {
    if (!session) return aller('reconnecter');
    memoire.garder('commande', null);
    aller('verification');
    return suivre(q.get('retour') === 'echec' ? 1 : 8);
  }
  if (session) {
    // Un paiement dont l'annonce s'est perdue se rattrape ici, tout seul.
    await serveur({ action: 'verifier' }).catch(() => {});
    await lireAbonnements().catch(() => {});
    if (ecran === 'choix') dessiner();
  }
})();
