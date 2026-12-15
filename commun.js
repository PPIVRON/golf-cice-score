// Code commun à ppv.html, setup.html, index.html et index_cible.html (v41)

/* ---------- Accès ---------- */

// Empreinte SHA-256 du code d'accès. Pour changer de code : ouvrir ppv.html, puis dans la console
// hacher("NOUVEAUCODE").then(console.log) et coller le résultat ici. Tous les téléphones devront ressaisir le code.
// shortcut: simple barrière, contournable côté navigateur ; passer à un vrai serveur si des données privées sont ajoutées.
const EMPREINTE_ACCES = "b7dbf60cfc151e7f96b62b661c1b249b4a65e24d02133c6f65f7dfa897886b8e";

function normaliserCode(code) {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function hacher(code) {
  const octets = new TextEncoder().encode(normaliserCode(code));
  const h = await crypto.subtle.digest("SHA-256", octets);
  return [...new Uint8Array(h)].map(o => o.toString(16).padStart(2, "0")).join("");
}

function exigerAcces() {
  if (localStorage.getItem("golfAcces") !== EMPREINTE_ACCES) {
    window.location.replace("ppv.html");
    throw new Error("Accès non validé : retour à ppv.html");
  }
}

/* ---------- Partie en cours (conservée même si le téléphone ferme l'onglet) ---------- */

const CLE_PARTIE = "golfPartie";
let alerteSauvegardeFaite = false;

function lirePartie() {
  try {
    const partie = JSON.parse(localStorage.getItem(CLE_PARTIE));
    return partie?.setup?.players?.length ? partie : null;
  } catch {
    return null;
  }
}

function ecrirePartie(partie) {
  try {
    localStorage.setItem(CLE_PARTIE, JSON.stringify(partie));
  } catch (err) {
    console.error("Sauvegarde impossible :", err);
    if (!alerteSauvegardeFaite) {
      alerteSauvegardeFaite = true;
      alert("Attention : le téléphone refuse la sauvegarde. Note tes scores, ils seront perdus si la page se ferme.");
    }
  }
}

function partieACommence(partie) {
  return !!partie?.players?.some(p => p.holes.some(h => h.score !== null || h.putts !== null));
}

/* ---------- Classement ---------- */

// Tri sur l'écart au par : seule comparaison juste quand les joueurs n'ont pas saisi le même nombre de trous.
function calculerClassement(players) {
  return players
    .map(player => {
      const joues = player.holes.filter(h => h.score !== null);
      const score = joues.reduce((s, h) => s + h.score, 0);
      const diff = score - joues.reduce((s, h) => s + h.par, 0);
      return {
        trigram: player.trigram,
        score,
        diff,
        diffText: joues.length === 0 ? "—" : (diff === 0 ? "E" : (diff > 0 ? "+" + diff : String(diff))),
        holesPlayed: joues.length
      };
    })
    .sort((a, b) => (b.holesPlayed > 0) - (a.holesPlayed > 0) || a.diff - b.diff);
}

/* ---------- Conseil de club vers le green (version standard) ---------- */

function conseilsVersGreen(clubs, confort, distance) {
  if (typeof confort !== "object") confort = { max: confort, min: 85 }; // ancien format enregistré
  if (distance > 700) return ["Green à plus de 700 m : vérifie le trou sélectionné."];
  if (distance < 5) return [];

  const tries = [...clubs].sort((a, b) => b.distance - a.distance);
  const plusLong = tries[0];
  const plusCourt = tries[tries.length - 1];
  const nom = c => `${c.nom} (${c.distance} m)`;
  const choix = d => {
    const exact = tries.find(c => c.distance === d);
    if (exact) return nom(exact);
    const dessus = tries.filter(c => c.distance > d).pop();
    const dessous = tries.find(c => c.distance < d);
    return [dessus, dessous].filter(Boolean).map(nom).join(" ou ");
  };

  const textes = [];
  if (distance <= confort.max && distance >= confort.min) {
    textes.push(`Tu es dans ta zone de confort (${confort.max}-${confort.min} m)`);
  }

  if (distance < plusCourt.distance) {
    textes.push(`Green à ${distance} m : ${nom(plusCourt)} en coup partiel`);
    return textes;
  }
  if (distance <= plusLong.distance) {
    textes.push(`Green à ${distance} m : ${choix(distance)}`);
  } else {
    textes.push(`Green hors de portée en un coup (${distance} m)`);
  }

  const avance = distance - confort.max;
  if (avance > plusLong.distance) {
    textes.push(`Coup long : ${nom(plusLong)}, il restera environ ${distance - plusLong.distance} m`);
  } else if (avance >= plusCourt.distance) {
    textes.push(`Pour te laisser ${confort.max} m : avance de ${avance} m, ${choix(avance)}`);
  }
  return textes;
}

/* ---------- Écran allumé pendant le GPS ---------- */

let verrouEcran = null;
let ecranVoulu = false;
let demandeEnCours = false;

async function garderEcranAllume(actif) {
  ecranVoulu = actif;
  if (!actif) {
    verrouEcran?.release();
    verrouEcran = null;
    return;
  }
  if (demandeEnCours || !("wakeLock" in navigator) || document.visibilityState !== "visible") return;
  demandeEnCours = true;
  try {
    const verrou = await navigator.wakeLock.request("screen");
    if (!ecranVoulu) return verrou.release(); // GPS arrêté entre-temps
    verrouEcran?.release();
    verrouEcran = verrou;
  } catch (err) {
    console.warn("Écran non maintenu allumé (mode économie d'énergie ?)", err);
  } finally {
    demandeEnCours = false;
  }
}

// Le téléphone libère le verrou dès que l'appli passe en arrière-plan.
document.addEventListener("visibilitychange", () => {
  if (ecranVoulu && document.visibilityState === "visible") garderEcranAllume(true);
});
// L'iPhone peut refuser la reprise automatique : nouvel essai au premier toucher.
document.addEventListener("click", () => {
  if (ecranVoulu && (!verrouEcran || verrouEcran.released)) garderEcranAllume(true);
});

/* ---------- Changement de trou par balayage ---------- */

function installerBalayage(changerTrou) {
  let depart = null;
  document.addEventListener("touchstart", e => {
    const x = e.touches[0].clientX;
    const bord = x < 30 || x > window.innerWidth - 30; // geste précédent / suivant de Safari
    const ignore = bord || e.touches.length > 1 || e.target.closest("#mapContainer, .modal, input");
    depart = ignore ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }, { passive: true });
  document.addEventListener("touchend", e => {
    if (!depart) return;
    const dx = e.changedTouches[0].clientX - depart.x;
    const dy = e.changedTouches[0].clientY - depart.y;
    depart = null;
    if (Math.abs(dx) >= 60 && Math.abs(dx) > 2 * Math.abs(dy)) changerTrou(dx < 0 ? 1 : -1);
  });
}

/* ---------- Carte plein écran ---------- */

function installerPleinEcran(getMap) {
  const basculer = () => {
    const map = getMap();
    const centre = map?.getCenter();
    document.body.classList.toggle("carte-plein-ecran");
    setTimeout(() => {
      if (!map) return;
      map.invalidateSize();
      map.setView(centre, map.getZoom(), { animate: false }); // leaflet-rotate ne garde pas le centre
    }, 100);
  };
  document.getElementById("fullscreenMapBtn").addEventListener("click", basculer);
  document.getElementById("closeFullscreenBtn").addEventListener("click", basculer);
}

/* ---------- Boussole ---------- */

function capBoussole(e) {
  if (Number.isFinite(e.webkitCompassHeading)) return e.webkitCompassHeading; // iPhone
  if (e.absolute && Number.isFinite(e.alpha)) return (360 - e.alpha) % 360;   // Android
  return null;
}

function installerBoussole(getMap, estEnPause) {
  const bouton = document.getElementById("compassBtn");
  // iPhone : deviceorientation ; Android : deviceorientationabsolute. capBoussole ignore les valeurs inutilisables.
  const evenements = ["deviceorientation", "deviceorientationabsolute"];
  let active = false;
  let recu = false;

  function surOrientation(e) {
    const cap = capBoussole(e);
    if (cap === null) return;
    if (!recu) {
      recu = true;
      bouton.textContent = "🧭✅";
    }
    const map = getMap();
    if (map && !estEnPause()) map.setBearing(-cap);
  }

  function arreter(texte) {
    active = false;
    evenements.forEach(n => window.removeEventListener(n, surOrientation));
    getMap()?.setBearing(0);
    bouton.textContent = texte;
  }

  bouton.addEventListener("click", async () => {
    if (active) return arreter("🧭");
    if (typeof DeviceOrientationEvent !== "undefined" &&
        typeof DeviceOrientationEvent.requestPermission === "function") {
      const reponse = await DeviceOrientationEvent.requestPermission().catch(() => "denied");
      if (reponse !== "granted") {
        bouton.textContent = "🧭❌";
        return;
      }
    }
    active = true;
    recu = false;
    bouton.textContent = "🧭…";
    evenements.forEach(n => window.addEventListener(n, surOrientation));
    setTimeout(() => { if (active && !recu) arreter("🧭❌"); }, 3000);
  });
}
