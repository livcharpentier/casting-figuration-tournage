// ==========================================================
// CONFIG
// ==========================================================

// Empêche le navigateur d'ouvrir/afficher en grand un fichier glissé qui atterrit
// en dehors d'une zone de dépôt précise (comportement par défaut du navigateur qui,
// sinon, quitte l'appli et fait perdre tout ce qui était en cours de saisie).
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

const SUPABASE_URL = "https://ljregtoosrhetgocvrkg.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxqcmVndG9vc3JoZXRnb2N2cmtnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczMjc5NDAsImV4cCI6MjA5MjkwMzk0MH0.Ij9HGLABdcC2sF4iNiEo8tDJKUrIIlaueniYo2ESOA4";
// Lien « mot de passe oublié » reçu par mail : à repérer avant que Supabase ne lise l'adresse
const LIEN_REINIT = /type=recovery/.test(location.hash);
const ERREUR_LIEN = /error_description=/.test(location.hash);
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const BUCKET = "casting-media";

// ==========================================================
// FICHIERS PRIVÉS : liens temporaires signés
// Les adresses enregistrées en base restent au format « public » (identifiant du fichier).
// À la lecture, elles sont remplacées par un lien signé valable 7 jours ;
// à l'écriture, un lien signé est reconverti au format enregistré.
// ==========================================================
const PREFIXE_PUBLIC = SUPABASE_URL + "/storage/v1/object/public/";
const PREFIXE_SIGNE = SUPABASE_URL + "/storage/v1/object/sign/";
const cacheLiensSignes = {}; // "bucket/chemin" -> lien signé
function cheminDepuisUrl(u) {
  if (typeof u !== "string") return null;
  let reste = null;
  if (u.startsWith(PREFIXE_PUBLIC)) reste = u.slice(PREFIXE_PUBLIC.length);
  else if (u.startsWith(PREFIXE_SIGNE)) reste = u.slice(PREFIXE_SIGNE.length).split("?")[0];
  if (!reste) return null;
  try { reste = decodeURIComponent(reste); } catch (e) {}
  const i = reste.indexOf("/");
  return i > 0 ? { bucket: reste.slice(0, i), chemin: reste.slice(i + 1), cle: reste } : null;
}
function versFormatEnregistre(v) {
  if (typeof v === "string") {
    if (v.startsWith(PREFIXE_SIGNE)) { const c = cheminDepuisUrl(v); return c ? PREFIXE_PUBLIC + c.bucket + "/" + c.chemin : v; }
    return v;
  }
  if (Array.isArray(v)) return v.map(versFormatEnregistre);
  if (v && typeof v === "object" && !(v instanceof Blob) && !(v instanceof Date)) {
    const o = {};
    Object.keys(v).forEach((k) => { o[k] = versFormatEnregistre(v[k]); });
    return o;
  }
  return v;
}
function collecterUrls(v, acc) {
  if (typeof v === "string") { const c = cheminDepuisUrl(v); if (c && !cacheLiensSignes[c.cle]) acc.push(c); }
  else if (Array.isArray(v)) v.forEach((x) => collecterUrls(x, acc));
  else if (v && typeof v === "object") Object.keys(v).forEach((k) => collecterUrls(v[k], acc));
}
function remplacerUrls(v) {
  if (Array.isArray(v)) { v.forEach((x, i) => { if (typeof x === "string") { const c = cheminDepuisUrl(x); if (c && cacheLiensSignes[c.cle]) v[i] = cacheLiensSignes[c.cle]; } else remplacerUrls(x); }); return; }
  if (v && typeof v === "object") Object.keys(v).forEach((k) => {
    const x = v[k];
    if (typeof x === "string") { const c = cheminDepuisUrl(x); if (c && cacheLiensSignes[c.cle]) v[k] = cacheLiensSignes[c.cle]; }
    else remplacerUrls(x);
  });
}
async function signerUrlsDans(data) {
  const manquants = [];
  collecterUrls(data, manquants);
  const parBucket = {};
  manquants.forEach((c) => { (parBucket[c.bucket] = parBucket[c.bucket] || new Set()).add(c.chemin); });
  for (const bucket of Object.keys(parBucket)) {
    const chemins = [...parBucket[bucket]];
    for (let i = 0; i < chemins.length; i += 100) {
      const lot = chemins.slice(i, i + 100);
      const { data: signes } = await sb.storage.from(bucket).createSignedUrls(lot, 60 * 60 * 24 * 7);
      (signes || []).forEach((r, k) => { if (r && r.signedUrl) cacheLiensSignes[bucket + "/" + lot[k]] = r.signedUrl; });
    }
  }
  remplacerUrls(data);
  return data;
}
// Branche la signature sur toutes les lectures et la conversion sur toutes les écritures
(function brancherLiensSignes() {
  try {
    const qb = sb.from("personnes");
    const protoQB = Object.getPrototypeOf(qb);
    ["insert", "update", "upsert"].forEach((m) => {
      const orig = protoQB[m];
      if (typeof orig !== "function") return;
      protoQB[m] = function (valeurs, ...reste) { return orig.call(this, versFormatEnregistre(valeurs), ...reste); };
    });
    let proto = Object.getPrototypeOf(qb.select("id"));
    while (proto && !Object.prototype.hasOwnProperty.call(proto, "then")) proto = Object.getPrototypeOf(proto);
    if (proto) {
      const origThen = proto.then;
      proto.then = function (ok, ko) {
        return origThen.call(this, async (res) => {
          try { if (res && res.data) await signerUrlsDans(res.data); } catch (e) { console.warn("Liens signés", e); }
          return ok ? ok(res) : res;
        }, ko);
      };
    }
  } catch (e) { console.warn("Impossible de brancher les liens signés", e); }
})();

const ROLE_TYPES = [
  { value: "silhouette", label: "Silhouette" },
  { value: "silhouette_parlante", label: "Silhouette parlante" },
  { value: "enfant", label: "Enfant" },
  { value: "cascadeur", label: "Cascadeur" },
  { value: "petit_role", label: "Petit rôle" },
];

let state = {
  personnes: [],
  currentEditingPersonneId: null,
  pendingPhotoFile: null,
  modalModifie: false,
  pendingDocsAfterSave: [],
  jours: [],
  currentDepouillementJourId: null,
  currentHmcJourId: null,
  hmcRealtimeChannel: null,
  lastTrombiSummary: [],
  lastTrombiRawList: [],
  films: [],
  currentFilmId: localStorage.getItem("castingFiguration_currentFilmId") || null,
  filmDocumentsCache: [],
  currentPresenceJourId: null,
  currentEmargementJourId: null,
  currentContratJourId: null,
  contratRolesJour: [],
  contratsPretsAImprimer: [],
  importMasseResultats: [],
  importMailsMasseResultats: [],
  importMailsMasseFichiers: [],
  groupesDoublons: [],
  motsRechercheIntelligente: [],
  derniereRechercheIntelligenteMot: null,
  motsRechercheIntelligentePersonnes: [],
  derniereRechercheIntelligentePersonnesMot: null,
  currentPrepayeJourId: null,
  currentRecapAdminJourId: null,
};

// ==========================================================
// UTILS
// ==========================================================
function esc(str) {
  if (str === null || str === undefined) return "";
  return String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Extrait juste la ville à partir d'une adresse complète (si un code postal à 5 chiffres est trouvé),
// pour un affichage plus compact sur les cartes. Sinon, renvoie l'adresse telle quelle.
// Calcule l'âge probable AUJOURD'HUI à partir de l'âge enregistré et de l'année de la photo
// (utile pour les enfants, dont l'âge change vite — permet de repérer une photo à mettre à jour).
function ageEstimeAujourdhuiTexte(p) {
  if (!p.age || !p.photo_annee) return "";
  const anneeActuelle = new Date().getFullYear();
  const ecart = anneeActuelle - p.photo_annee;
  if (ecart <= 0) return "";
  return ` (≈${p.age + ecart} ans en ${anneeActuelle})`;
}

function extraireVilleDepartement(adresse) {
  if (!adresse) return "";
  const m = adresse.match(/(\d{5})\s+([^\d,]+?)\s*$/);
  if (!m) return adresse;
  return m[2].trim();
}
function openModal(html) {
  const overlay = document.getElementById("modal-overlay");
  overlay.innerHTML = `<div class="modal">${html}</div>`;
  overlay.classList.add("active");
  state.modalModifie = false;
  // Marque le formulaire comme "modifié" dès qu'on tape/change quelque chose à l'intérieur
  overlay.oninput = () => { state.modalModifie = true; };
  overlay.onchange = () => { state.modalModifie = true; };
  overlay.onclick = (e) => { if (e.target === overlay) closeModalAvecConfirmation(); };
}
function closeModal() {
  document.getElementById("modal-overlay").classList.remove("active");
  document.getElementById("modal-overlay").innerHTML = "";
  state.pendingPhotoFile = null;
  state.modalModifie = false;
}
function closeModalAvecConfirmation() {
  if (state.modalModifie) {
    if (!confirm("Des informations ont été saisies mais pas encore enregistrées. Si tu fermes maintenant, elles seront perdues.\n\nFermer quand même sans enregistrer ?")) return;
  }
  closeModal();
}
async function uploadToStorage(file, prefix) {
  const ext = file.name.split(".").pop();
  const path = `${prefix}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, file);
  if (error) throw error;
  const { data } = sb.storage.from(BUCKET).getPublicUrl(path);
  // Renvoie un lien signé (affichable) ; il est reconverti au format enregistré à l'écriture en base
  const res = { url: data.publicUrl };
  await signerUrlsDans(res);
  return res.url;
}
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// Détecte le vrai format d'une image à partir de ses premiers octets (signature),
// car un fichier mal nommé (ex: .jpg qui est en réalité un PNG) trompe file.type.
// Redimensionne et recompresse une image avant de l'envoyer à l'IA, pour éviter
// de dépasser la taille maximale acceptée par le serveur (plusieurs photos haute
// résolution peuvent vite peser très lourd une fois encodées en base64).
// Convertit un PDF (ex: CV) en une série d'images compressées (une par page, jusqu'à maxPages)
// au lieu d'envoyer le PDF brut, pour éviter de dépasser la taille maximale acceptée par le serveur.
async function convertirPdfEnImagesCompressees(file, maxPages = 3, maxDim = 1400, qualite = 0.75) {
  if (typeof pdfjsLib !== "undefined") {
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const nbPages = Math.min(pdf.numPages, maxPages);
  const images = [];
  for (let i = 1; i <= nbPages; i++) {
    const page = await pdf.getPage(i);
    const viewportBrut = page.getViewport({ scale: 1 });
    const echelle = Math.min(1.6, maxDim / Math.max(viewportBrut.width, viewportBrut.height));
    const viewport = page.getViewport({ scale: Math.max(echelle, 0.5) });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
    const dataUrl = canvas.toDataURL("image/jpeg", qualite);
    images.push(dataUrl.split(",")[1]);
  }
  return images;
}

// Lit le texte d'un CV PDF (texte réel + liens mailto:/tel: cachés derrière les mots),
// pour que l'IA retrouve à coup sûr le mail et le téléphone, même écrits en petit.
async function extraireTextePdf(file, maxPages = 4) {
  try {
    if (typeof pdfjsLib === "undefined") return "";
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    const morceaux = [];
    for (let i = 1; i <= Math.min(pdf.numPages, maxPages); i++) {
      const page = await pdf.getPage(i);
      const contenu = await page.getTextContent();
      morceaux.push(contenu.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join(""));
      try {
        const annots = await page.getAnnotations();
        annots.forEach((a) => { if (a.url) morceaux.push("Lien : " + a.url); });
      } catch (e) { /* pas de liens */ }
    }
    return morceaux.join("\n").replace(/[ \t]+/g, " ").trim().slice(0, 8000);
  } catch (e) {
    return "";
  }
}

// Filet de sécurité si l'IA n'a pas trouvé le mail ou le téléphone : on les cherche dans le texte
function trouverEmail(texte) {
  const m = String(texte || "").replace(/mailto:/gi, " ").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return m ? m[0].replace(/\.$/, "") : "";
}
function trouverTelephone(texte) {
  const t = String(texte || "").replace(/tel:/gi, " ");
  const m = t.match(/(?:\+33|0033)[\s.\-]?\(?0?\)?[\s.\-]?[1-9](?:[\s.\-]?\d{2}){4}/) || t.match(/\b0[1-9](?:[\s.\-]?\d{2}){4}\b/);
  if (!m) return "";
  let chiffres = m[0].replace(/\D/g, "");
  if (chiffres.startsWith("0033")) chiffres = "0" + chiffres.slice(4);
  else if (chiffres.startsWith("33")) chiffres = "0" + chiffres.slice(2);
  chiffres = chiffres.replace(/^00/, "0");
  return chiffres.length === 10 ? chiffres.replace(/(\d{2})(?=\d)/g, "$1 ").trim() : m[0].trim();
}

async function redimensionnerImagePourAnalyse(file, maxDim = 1400, qualite = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width > height) { height = Math.round((height * maxDim) / width); width = maxDim; }
        else { width = Math.round((width * maxDim) / height); height = maxDim; }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      const dataUrl = canvas.toDataURL("image/jpeg", qualite);
      resolve(dataUrl.split(",")[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Impossible de lire cette image")); };
    img.src = url;
  });
}

async function detecterTypeImageReel(file) {
  try {
    const buffer = await file.slice(0, 12).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const hex = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex.startsWith("89504e47")) return "image/png";
    if (hex.startsWith("ffd8ff")) return "image/jpeg";
    if (hex.startsWith("47494638")) return "image/gif";
    if (hex.startsWith("52494646")) return "image/webp";
    return file.type || "image/jpeg";
  } catch (e) {
    return file.type || "image/jpeg";
  }
}

// ==========================================================
// TAB NAVIGATION
// ==========================================================
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("tab-" + btn.dataset.tab).classList.add("active");
    if (btn.dataset.tab === "depouillement") initFilmSelectors().then(() => { loadJoursDropdown("depouillement-jour-select", onDepouillementJourChange); loadFilmDocuments(state.currentFilmId); });
  });
});

document.querySelectorAll(".subtab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".subtab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".subtab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById("subtab-" + btn.dataset.subtab).classList.add("active");
  });
});

// ==========================================================
// ONGLET PERSONNES
// ==========================================================
async function loadPersonnes() {
  const { data, error } = await sb.from("personnes").select("*").order("nom", { ascending: true });
  if (error) { console.error(error); return; }
  state.personnes = data || [];
  renderPersonnesGrid();
  majBoutonDoublons();
  majBoutonDaterPhotos();
}

function renderPersonnesGrid() {
  const search = document.getElementById("search-personnes").value.trim().toLowerCase();
  const grid = document.getElementById("personnes-grid");
  let list = state.personnes;
  if (search) {
    const motsCles = (search === state.derniereRechercheIntelligentePersonnesMot && state.motsRechercheIntelligentePersonnes.length)
      ? state.motsRechercheIntelligentePersonnes
      : [search];
    list = list.filter((p) => {
      const champs = [
        `${p.nom} ${p.prenom}`, p.metier, p.competences_particulieres, p.signes_particuliers,
        p.experience_parcours, p.notes, p.agence,
      ];
      return champs.some((c) => {
        const valeur = (c || "").toLowerCase();
        return motsCles.some((mot) => valeur.includes(mot));
      });
    });
  }

  // Recherche par nom : sans accents, dans n'importe quel ordre (« Marie Dupont » ou « Dupont Marie »), ou par tél. / e-mail
  const brutNom = (document.getElementById("search-nom") || {}).value || "";
  const qNom = normDoublon(brutNom);
  if (qNom) list = list.filter((p) => correspondNom(p, brutNom));
  afficherInfoRechercheNom(brutNom, list);

  const genreChoisi = document.getElementById("genre-personnes").value;
  if (genreChoisi) list = list.filter((p) => p.genre === genreChoisi);
  const lieuChoisi = normDoublon(document.getElementById("lieu-personnes").value);
  if (lieuChoisi) list = list.filter((p) => normDoublon(p.adresse).includes(lieuChoisi));
  const anneeChoisie = document.getElementById("annee-entree-personnes").value;
  if (anneeChoisie) list = list.filter((p) => p.created_at && new Date(p.created_at).getFullYear() === Number(anneeChoisie));
  list = trierTrombi(list, document.getElementById("tri-personnes").value);
  const filtreActif = search || qNom || genreChoisi || lieuChoisi || anneeChoisie;

  const totalGeneral = state.personnes.length;
  const nbComediens = state.personnes.filter((p) => p.type_personne === "comedien").length;
  const nbFigurants = state.personnes.filter((p) => p.type_personne === "figurant").length;
  const nbComediensFigurants = state.personnes.filter((p) => p.type_personne === "comedien_figurant").length;
  const compteurEl = document.getElementById("personnes-total-count");
  compteurEl.textContent = filtreActif
    ? `${list.length} personne(s) affichée(s) sur ${totalGeneral} au total (${nbComediens} comédien(s), ${nbFigurants} figurant(s), ${nbComediensFigurants} comédien(s)+figurant(s))`
    : `${totalGeneral} personne(s) au total (${nbComediens} comédien(s), ${nbFigurants} figurant(s), ${nbComediensFigurants} comédien(s)+figurant(s))`;

  if (!list.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">Aucune personne trouvée.</div>`;
    return;
  }
  grid.innerHTML = list.map((p) => `
    <div class="person-card" onclick="openFicheModal('${p.id}')" style="position:relative;">
      <button class="btn-icon" title="Modifier" onclick="event.stopPropagation(); openPersonneModal('${p.id}')" style="position:absolute; top:6px; left:6px; background:rgba(0,0,0,.55); border-radius:6px; z-index:2; font-size:11px; padding:4px 8px;">Modifier</button>
      <button class="btn-icon" title="Supprimer" onclick="event.stopPropagation(); quickDeletePersonne('${p.id}')" style="position:absolute; top:6px; right:6px; background:rgba(0,0,0,.55); border-radius:6px; z-index:2; font-size:11px; padding:4px 8px;">Supprimer</button>
      <div class="photo" style="${p.photo_url ? `background-image:url('${esc(p.photo_url)}')` : ""}">${p.photo_url ? "" : ""}</div>
      <div class="info">
        <div class="name">${esc(p.prenom)} ${esc(p.nom)}</div>
        <div class="meta">${p.taille_cm ? p.taille_cm + " cm" : ""} ${p.age ? "· " + p.age + " ans" + esc(ageEstimeAujourdhuiTexte(p)) : ""}</div>
        ${p.adresse ? `<div class="meta">${esc(extraireVilleDepartement(p.adresse))}</div>` : ""}
        ${p.telephone ? `<div class="meta"><a href="tel:${esc(p.telephone.replace(/\s/g, ""))}" onclick="event.stopPropagation()" style="color:var(--accent);">${esc(p.telephone)}</a></div>` : ""}
        ${p.email ? `<div class="meta" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"><a href="mailto:${esc(p.email)}" onclick="event.stopPropagation()" style="color:var(--accent);">${esc(p.email)}</a></div>` : ""}
        <span class="badge ${p.type_personne}">${p.type_personne === "comedien" ? "Comédien" : p.type_personne === "figurant" ? "Figurant" : "Comédien+Fig."}</span>
        <div style="margin-top:4px;">${photoDateBadgeHtml(p.photo_annee)}</div>
        <select onclick="event.stopPropagation()" onchange="event.stopPropagation(); corrigerGenreRapide('${p.id}', this.value)" style="margin-top:6px; width:100%; font-size:11px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:6px; padding:3px 4px;">
          <option value="" ${!p.genre ? "selected" : ""}>Genre ?</option>
          <option value="Homme" ${p.genre === "Homme" ? "selected" : ""}>Homme</option>
          <option value="Femme" ${p.genre === "Femme" ? "selected" : ""}>Femme</option>
          <option value="Enfant" ${p.genre === "Enfant" ? "selected" : ""}>Enfant</option>
        </select>
      </div>
    </div>
  `).join("");
}

function envoyerDemandeRenouvellement(liste, anneeMax) {
  if (!liste.length) { alert("Aucune personne avec une adresse mail dans cette sélection."); return; }
  const emails = liste.map((p) => p.email).filter(Boolean).join(",");
  const sujet = "Renouvellement de votre photo de casting";
  const corps = `Bonjour,\n\nDans le cadre de la mise à jour de notre base de casting, nous constatons que votre photo actuelle date de ${anneeMax} ou d'avant.\n\nSi vous disposez d'une photo plus récente, merci de nous la faire parvenir par retour de mail (répondez directement à ce message avec la photo en pièce jointe).\n\nMerci d'avance et à bientôt,`;
  window.location.href = `mailto:?bcc=${encodeURIComponent(emails)}&subject=${encodeURIComponent(sujet)}&body=${encodeURIComponent(corps)}`;
}

async function corrigerGenreRapide(personneId, genre) {
  await sb.from("personnes").update({ genre: genre || null }).eq("id", personneId);
  const p = state.personnes.find((x) => x.id === personneId);
  if (p) p.genre = genre || null;
}

function photoDateBadgeHtml(year) {
  if (!year) return `<span class="badge" style="background:var(--surface-2); color:var(--text-muted);">Année inconnue</span>`;
  const currentYear = new Date().getFullYear();
  const age = currentYear - Number(year);
  let color, bg, label;
  if (age <= 1) { color = "var(--green)"; bg = "rgba(111,174,122,.18)"; label = "Photo récente"; }
  else if (age <= 3) { color = "#E0A030"; bg = "rgba(224,160,48,.18)"; label = "À vérifier"; }
  else { color = "var(--red)"; bg = "rgba(217,105,95,.2)"; label = "Attention : À renouveler"; }
  return `<span class="badge" style="background:${bg}; color:${color};">${year} — ${label}</span>`;
}

const CAT_PHOTO_LABELS = { portrait: "Portrait", pied: "En pied", vehicule: "Véhicule", tenue_chic: "Tenue chic", animal: "Animal", autre: "Autre" };
const TYPE_DOC_LABELS = { cv: "CV", demo_video: "Démo vidéo", demo_lien: "Démo (lien)", photo: "Photo", autre: "Autre" };

// ---------- Téléchargement des documents (CV, photos, démos) ----------
function nomFichierDoc(d, p) {
  const base = String(d.libelle || "").trim();
  const ext = ((base.match(/\.([a-z0-9]{2,5})$/i) || String(d.fichier_url || "").split("?")[0].match(/\.([a-z0-9]{2,5})$/i) || [])[1] || "pdf").toLowerCase();
  const nomPersonne = p ? `${p.prenom || ""}_${p.nom || ""}`.trim().replace(/\s+/g, "_").replace(/^_|_$/g, "") : "";
  const type = { cv: "CV", photo: "Photo", demo_video: "Demo" }[d.type_document] || "Document";
  return nomPersonne ? `${type}_${nomPersonne}.${ext}` : (base || `${type}.${ext}`);
}
async function telechargerDocument(url, nom, bouton) {
  const texte = bouton ? bouton.textContent : "";
  try {
    if (bouton) { bouton.disabled = true; bouton.textContent = "…"; }
    const rep = await fetch(url);
    if (!rep.ok) throw new Error("HTTP " + rep.status);
    const blob = await rep.blob();
    const lien = document.createElement("a");
    lien.href = URL.createObjectURL(blob);
    lien.download = nom || "document";
    document.body.appendChild(lien);
    lien.click();
    lien.remove();
    setTimeout(() => URL.revokeObjectURL(lien.href), 4000);
  } catch (e) {
    window.open(url, "_blank"); // à défaut, on l'ouvre : enregistrement possible depuis le lecteur PDF
  } finally {
    if (bouton) { bouton.disabled = false; bouton.textContent = texte; }
  }
}
document.addEventListener("click", (e) => {
  const b = e.target.closest(".btn-telecharger-doc");
  if (!b) return;
  e.preventDefault();
  telechargerDocument(b.dataset.url, b.dataset.nom, b);
});

async function openFicheModal(id) {
  const p = state.personnes.find((x) => x.id === id);
  if (!p) return;
  const { data: docs } = await sb.from("documents_personne").select("*").eq("personne_id", id).order("created_at", { ascending: false });
  const documents = docs || [];
  const photos = documents.filter((d) => d.type_document === "photo" && d.fichier_url);
  if (p.photo_url && !photos.some((d) => d.fichier_url === p.photo_url)) {
    photos.unshift({ id: "principale", fichier_url: p.photo_url, categorie_photo: "portrait" });
  }
  const autresDocs = documents.filter((d) => d.type_document !== "photo");
  // Galerie dans l'ordre chronologique : on voit l'évolution de la personne
  const anneeDe = (d) => Number(d.annee_photo || (d.id === "principale" || d.fichier_url === p.photo_url ? p.photo_annee : 0)) || 9999;
  photos.sort((a, b) => anneeDe(a) - anneeDe(b));
  const depuis = p.created_at ? new Date(p.created_at) : null;
  const ansDepuis = depuis ? Math.floor((Date.now() - depuis) / (365.25 * 864e5)) : 0;

  const infoLine = (label, val) => val ? `<div style="margin-bottom:6px;"><span style="color:var(--text-muted); font-size:11px; text-transform:uppercase; letter-spacing:.3px;">${label}</span><br>${esc(val)}</div>` : "";
  const linkLine = (label, url) => url ? `<div style="margin-bottom:6px;"><span style="color:var(--text-muted); font-size:11px; text-transform:uppercase; letter-spacing:.3px;">${label}</span><br><a href="${esc(url)}" target="_blank" style="color:var(--accent);">${esc(url)}</a></div>` : "";

  const currentPhotoDoc = documents.find((d) => d.type_document === "photo" && d.fichier_url === p.photo_url);
  const photoYear = (currentPhotoDoc && currentPhotoDoc.annee_photo) || p.photo_annee || null;
  const photoDateBadge = photoDateBadgeHtml(photoYear);

  openModal(`
    <span class="close-x" onclick="closeModal()">×</span>
    <div style="display:flex; gap:16px; flex-wrap:wrap; margin-bottom:16px;">
      <div class="photo" style="width:140px; height:180px; border-radius:10px; flex-shrink:0; background-size:contain; background-repeat:no-repeat; background-position:center; background-color:var(--surface-2); ${p.photo_url ? `background-image:url('${esc(p.photo_url)}')` : ""}">${p.photo_url ? "" : ""}</div>
      <div style="flex:1; min-width:200px;">
        <h2 style="margin:0 0 6px;">${esc(p.prenom)} ${esc(p.nom)}</h2>
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:8px;">
          <span class="badge ${p.type_personne}">${p.type_personne === "comedien" ? "Comédien" : p.type_personne === "figurant" ? "Figurant" : "Comédien+Fig."}</span>
          ${photoDateBadge}
        </div>
        ${depuis ? `<div style="font-size:12px; color:var(--text-muted);">Première demande le ${depuis.toLocaleDateString("fr-FR")}${ansDepuis >= 1 ? ` (il y a ${ansDepuis} an${ansDepuis > 1 ? "s" : ""})` : ""}</div>` : ""}
        <div style="margin-top:10px; font-size:13px; color:var(--text);">
          ${p.taille_cm ? "Taille : " + p.taille_cm + " cm &nbsp;·&nbsp; " : ""}${p.age ? "Âge : " + p.age + " ans" + esc(ageEstimeAujourdhuiTexte(p)) : ""}
          ${p.metier ? `<br>Métier : ${esc(p.metier)}` : ""}
          ${p.telephone ? `<br>Tél : ${esc(p.telephone)}` : ""}
          ${p.email ? `<br>Email : ${esc(p.email)}` : ""}
          ${p.adresse ? `<br>Adresse : ${esc(p.adresse)}` : ""}
        </div>
      </div>
    </div>

    ${photos.length ? `
    <fieldset>
      <legend>Photos (${photos.length}, de la plus ancienne à la plus récente) — clique "Utiliser pour le trombi" pour changer la photo affichée dans le Trombinoscope</legend>
      <div style="display:flex; gap:10px; flex-wrap:wrap;">
        ${photos.map((d) => {
          const isCurrent = p.photo_url === d.fichier_url;
          const year = d.annee_photo || (d.id === "principale" ? p.photo_annee : null);
          let yearColor = "var(--text-muted)";
          if (year) {
            const age = new Date().getFullYear() - Number(year);
            yearColor = age <= 1 ? "var(--green)" : age <= 3 ? "#E0A030" : "var(--red)";
          }
          return `
          <div style="width:100px;">
            <a href="${esc(d.fichier_url)}" target="_blank" style="text-decoration:none; color:inherit;">
              <div style="width:100px; height:120px; border-radius:8px; background:var(--surface-2); background-image:url('${esc(d.fichier_url)}'); background-size:contain; background-repeat:no-repeat; background-position:center; ${isCurrent ? "outline:2px solid var(--accent);" : ""}"></div>
            </a>
            <div style="font-size:11px; color:var(--text-muted); text-align:center; margin-top:4px;">${CAT_PHOTO_LABELS[d.categorie_photo] || "Autre"}</div>
            ${/^Photo (envoyée|fusionnée)/.test(d.libelle || "") ? `<div style="font-size:10px; color:var(--text-muted); text-align:center;">${esc(d.libelle.replace(/^Photo envoyée /, "Envoyée ").replace(/^Photo fusionnée \(fiche du ([^)]*)\)/, "Envoyée le $1"))}</div>` : ""}
            <input type="number" class="fiche-annee-edit" data-doc-id="${d.id}" data-personne-id="${p.id}" value="${year ?? ""}" placeholder="Année" style="width:100%; text-align:center; font-size:11px; font-weight:700; color:${yearColor}; background:var(--surface-2); border:1px solid var(--border); border-radius:5px; padding:2px 0; margin-top:2px;">
            ${isCurrent
              ? `<div style="font-size:10px; color:var(--accent); text-align:center; margin-top:2px;">Photo trombi actuelle</div>`
              : `<button type="button" class="btn-icon" style="font-size:10px; width:100%; text-align:center; margin-top:2px;" onclick="setPhotoTrombi('${p.id}', '${esc(d.fichier_url).replace(/'/g, "\\'")}')">Utiliser pour le trombi</button>`}
            <button type="button" class="btn-icon" style="font-size:10px; width:100%; text-align:center; margin-top:2px; color:var(--red);" onclick="supprimerPhotoGalerie('${p.id}', '${d.id}')">Supprimer</button>
          </div>
        `;
        }).join("")}
      </div>
    </fieldset>` : ""}

    <fieldset>
      <legend>Physique &amp; compétences</legend>
      <div style="columns:2; column-gap:20px;">
        ${infoLine("Poids", p.poids_kg ? p.poids_kg + " kg" : "")}
        ${infoLine("Pointure", p.pointure)}
        ${infoLine("Tour de taille", p.tour_taille)}
        ${infoLine("Tour de poitrine", p.tour_poitrine)}
        ${infoLine("Yeux", p.couleur_yeux)}
        ${infoLine("Cheveux", p.couleur_cheveux)}
        ${infoLine("Morphologie", p.morphologie)}
        ${infoLine("Permis", p.permis_conduire ? (p.types_permis || "Oui") : "")}
        ${infoLine("Langues", p.langues)}
        ${infoLine("Compétences", p.competences_particulieres)}
        ${infoLine("Signes particuliers", p.signes_particuliers)}
      </div>
    </fieldset>

    ${p.experience_parcours ? `
    <fieldset>
      <legend>Expérience &amp; parcours</legend>
      <div style="white-space:pre-line; font-size:13px;">${esc(p.experience_parcours)}</div>
    </fieldset>` : ""}

    <fieldset>
      <legend>Contenu professionnel</legend>
      ${linkLine("Instagram", p.lien_instagram)}
      ${linkLine("YouTube / démo", p.lien_showreel)}
      ${linkLine("Site personnel", p.lien_site_web)}
      ${infoLine("Agence", p.agence)}
      ${linkLine("Lien agent/agence", p.lien_agent)}
      ${(!p.lien_instagram && !p.lien_showreel && !p.lien_site_web && !p.agence && !p.lien_agent) ? `<div style="color:var(--text-muted); font-size:13px;">Aucun lien renseigné.</div>` : ""}
    </fieldset>

    <fieldset>
      <legend>Documents (${autresDocs.length})</legend>
      ${autresDocs.length ? `
        <div class="doc-list">
          ${autresDocs.map((d) => `
            <div class="doc-item">
              <span class="type-tag">${TYPE_DOC_LABELS[d.type_document] || d.type_document}</span>
              <a href="${esc(d.fichier_url || d.lien_externe)}" target="_blank">${esc(d.libelle || d.fichier_url || d.lien_externe)}</a>
              ${d.fichier_url ? `<button type="button" class="btn-icon btn-telecharger-doc" data-url="${esc(d.fichier_url)}" data-nom="${esc(nomFichierDoc(d, p))}">Télécharger</button>` : ""}
            </div>
          `).join("")}
        </div>` : `<div style="color:var(--text-muted); font-size:13px;">Aucun document (CV, démo...) ajouté.</div>`}
    </fieldset>

    ${(p.parent_nom || p.parent_prenom || p.parent_telephone || p.parent_email || p.parent_profession || p.parent_notes) ? `
    <fieldset>
      <legend>Parent / tuteur</legend>
      <div style="font-size:13px;">
        ${p.parent_prenom || p.parent_nom ? `${esc(p.parent_prenom)} ${esc(p.parent_nom)}<br>` : ""}
        ${p.parent_telephone ? `Tél : ${esc(p.parent_telephone)}<br>` : ""}
        ${p.parent_email ? `Email : ${esc(p.parent_email)}<br>` : ""}
        ${p.parent_profession ? `Profession : ${esc(p.parent_profession)}<br>` : ""}
        ${p.parent_notes ? `<span style="white-space:pre-line;">${esc(p.parent_notes)}</span>` : ""}
      </div>
    </fieldset>` : ""}

    ${p.notes ? `
    <fieldset>
      <legend>Notes</legend>
      <div style="font-size:13px; white-space:pre-line;">${esc(p.notes)}</div>
    </fieldset>` : ""}

    <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:16px; flex-wrap:wrap;">
      <button class="btn secondary" id="btn-fiche-print">Imprimer</button>
      <button class="btn secondary" id="btn-fiche-email">Email</button>
      <button class="btn secondary" id="btn-fiche-whatsapp">WhatsApp</button>
      <button class="btn secondary" onclick="closeModal()">Fermer</button>
      <button class="btn" onclick="closeModal(); openPersonneModal('${p.id}')">Modifier</button>
    </div>
  `);

  document.getElementById("btn-fiche-print").addEventListener("click", () => printFiche(p, documents));
  document.getElementById("btn-fiche-email").addEventListener("click", () => shareFicheByEmail(p, documents));
  document.getElementById("btn-fiche-whatsapp").addEventListener("click", () => shareFicheByWhatsapp(p, documents));

  document.querySelectorAll(".fiche-annee-edit").forEach((input) => {
    input.addEventListener("blur", async () => {
      const val = input.value === "" ? null : Number(input.value);
      const docId = input.dataset.docId;
      const personneId = input.dataset.personneId;
      if (docId === "principale") {
        await sb.from("personnes").update({ photo_annee: val }).eq("id", personneId);
        const pers = state.personnes.find((x) => x.id === personneId);
        if (pers) pers.photo_annee = val;
      } else {
        await sb.from("documents_personne").update({ annee_photo: val }).eq("id", docId);
      }
    });
  });
}

function buildFicheSummaryText(p, documents) {
  const lines = [];
  lines.push(`${p.prenom} ${p.nom}`);
  lines.push(p.type_personne === "comedien" ? "Comédien" : p.type_personne === "figurant" ? "Figurant" : "Comédien + figurant");
  if (p.taille_cm) lines.push(`Taille : ${p.taille_cm} cm`);
  if (p.age) lines.push(`Âge : ${p.age} ans${ageEstimeAujourdhuiTexte(p)}`);
  if (p.metier) lines.push(`Métier : ${p.metier}`);
  if (p.telephone) lines.push(`Tél : ${p.telephone}`);
  if (p.email) lines.push(`Email : ${p.email}`);
  if (p.permis_conduire) lines.push(`Permis : ${p.types_permis || "oui"}`);
  if (p.competences_particulieres) lines.push(`Compétences : ${p.competences_particulieres}`);
  if (p.experience_parcours) lines.push(`\nExpérience :\n${p.experience_parcours}`);
  if (p.lien_instagram) lines.push(`Instagram : ${p.lien_instagram}`);
  if (p.lien_showreel) lines.push(`YouTube/démo : ${p.lien_showreel}`);
  if (p.lien_site_web) lines.push(`Site : ${p.lien_site_web}`);
  if (p.agence) lines.push(`Agence : ${p.agence}${p.lien_agent ? " - " + p.lien_agent : ""}`);
  if (p.photo_url) lines.push(`\nPhoto : ${p.photo_url}`);
  const cv = documents.find((d) => d.type_document === "cv");
  if (cv && cv.fichier_url) lines.push(`CV : ${cv.fichier_url}`);
  const demo = documents.find((d) => d.type_document === "demo_video" || d.type_document === "demo_lien");
  if (demo) lines.push(`Démo : ${demo.fichier_url || demo.lien_externe}`);
  return lines.join("\n");
}

function shareFicheByEmail(p, documents) {
  const subject = `Fiche - ${p.prenom} ${p.nom}`;
  const body = buildFicheSummaryText(p, documents);
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function shareFicheByWhatsapp(p, documents) {
  const text = buildFicheSummaryText(p, documents);
  window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, "_blank");
}

function printFiche(p, documents) {
  const photos = documents.filter((d) => d.type_document === "photo" && d.fichier_url);
  const autresDocs = documents.filter((d) => d.type_document !== "photo");
  const win = window.open("", "_blank");
  win.document.write(`
    <html><head><title>Fiche - ${esc(p.prenom)} ${esc(p.nom)}</title>
    <style>
      body{ font-family: Arial, sans-serif; padding:24px; color:#111; }
      h1{ margin:0 0 4px; font-size:22px; }
      .badge{ display:inline-block; font-size:11px; font-weight:700; text-transform:uppercase; background:#eee; padding:3px 8px; border-radius:12px; }
      .row{ display:flex; gap:20px; margin-bottom:20px; }
      .photo-main{ width:150px; height:190px; object-fit:contain; border-radius:8px; border:1px solid #ccc; background:#f4f4f4; }
      .section{ margin-top:16px; }
      .section h3{ font-size:12px; text-transform:uppercase; color:#666; border-bottom:1px solid #ccc; padding-bottom:4px; }
      .photos-grid{ display:flex; gap:10px; flex-wrap:wrap; }
      .photos-grid img{ width:90px; height:110px; object-fit:cover; border-radius:6px; border:1px solid #ccc; }
      .doc-line{ font-size:13px; margin-bottom:4px; }
      a{ color:#111; }
    </style>
    </head><body>
      <div class="row">
        ${p.photo_url ? `<img class="photo-main" src="${esc(p.photo_url)}">` : ""}
        <div>
          <h1>${esc(p.prenom)} ${esc(p.nom)}</h1>
          <span class="badge">${p.type_personne === "comedien" ? "Comédien" : p.type_personne === "figurant" ? "Figurant" : "Comédien + figurant"}</span>
          <p>
            ${p.taille_cm ? "Taille : " + p.taille_cm + " cm<br>" : ""}
            ${p.age ? "Âge : " + p.age + " ans<br>" : ""}
            ${p.metier ? "Métier : " + esc(p.metier) + "<br>" : ""}
            ${p.telephone ? "Tél : " + esc(p.telephone) + "<br>" : ""}
            ${p.email ? "Email : " + esc(p.email) + "<br>" : ""}
          </p>
        </div>
      </div>

      ${photos.length ? `<div class="section"><h3>Photos</h3><div class="photos-grid">${photos.map((d) => `<img src="${esc(d.fichier_url)}">`).join("")}</div></div>` : ""}

      <div class="section"><h3>Physique &amp; compétences</h3>
        <p>
          ${p.poids_kg ? "Poids : " + p.poids_kg + " kg<br>" : ""}
          ${p.pointure ? "Pointure : " + p.pointure + "<br>" : ""}
          ${p.couleur_yeux ? "Yeux : " + esc(p.couleur_yeux) + "<br>" : ""}
          ${p.couleur_cheveux ? "Cheveux : " + esc(p.couleur_cheveux) + "<br>" : ""}
          ${p.permis_conduire ? "Permis : " + esc(p.types_permis || "oui") + "<br>" : ""}
          ${p.langues ? "Langues : " + esc(p.langues) + "<br>" : ""}
          ${p.competences_particulieres ? "Compétences : " + esc(p.competences_particulieres) + "<br>" : ""}
        </p>
      </div>

      ${p.experience_parcours ? `<div class="section"><h3>Expérience &amp; parcours</h3><p style="white-space:pre-line;">${esc(p.experience_parcours)}</p></div>` : ""}

      <div class="section"><h3>Contenu professionnel</h3>
        <p>
          ${p.lien_instagram ? "Instagram : " + esc(p.lien_instagram) + "<br>" : ""}
          ${p.lien_showreel ? "YouTube/démo : " + esc(p.lien_showreel) + "<br>" : ""}
          ${p.lien_site_web ? "Site : " + esc(p.lien_site_web) + "<br>" : ""}
          ${p.agence ? "Agence : " + esc(p.agence) + "<br>" : ""}
        </p>
      </div>

      ${autresDocs.length ? `<div class="section"><h3>Documents</h3>${autresDocs.map((d) => `<div class="doc-line">${TYPE_DOC_LABELS[d.type_document] || d.type_document} : ${esc(d.libelle || d.fichier_url || d.lien_externe)}</div>`).join("")}</div>` : ""}

      ${p.notes ? `<div class="section"><h3>Notes</h3><p style="white-space:pre-line;">${esc(p.notes)}</p></div>` : ""}
    </body></html>
  `);
  win.document.close();
  win.focus();
  // Attendre que toutes les images soient bien chargées avant d'ouvrir l'impression
  let alreadyPrinted = false;
  const doPrint = () => { if (!alreadyPrinted) { alreadyPrinted = true; win.print(); } };
  const waitImagesAndPrint = () => {
    const imgs = Array.from(win.document.images || []);
    if (!imgs.length) { doPrint(); return; }
    let remaining = imgs.length;
    const done = () => { remaining -= 1; if (remaining <= 0) doPrint(); };
    imgs.forEach((img) => {
      if (img.complete) done();
      else { img.addEventListener("load", done); img.addEventListener("error", done); }
    });
    // Filet de sécurité si une image ne se charge jamais
    setTimeout(doPrint, 4000);
  };
  setTimeout(waitImagesAndPrint, 150);
}

async function supprimerPhotoGalerie(personneId, docId) {
  if (!confirm("Supprimer définitivement cette photo ?")) return;
  if (docId === "principale") {
    // C'est la photo principale (personnes.photo_url), pas un document distinct
    await sb.from("personnes").update({ photo_url: null }).eq("id", personneId);
  } else {
    await sb.from("documents_personne").delete().eq("id", docId);
  }
  await loadPersonnes();
  await openFicheModal(personneId);
}

async function setPhotoTrombi(personneId, url) {
  const p = state.personnes.find((x) => x.id === personneId);
  const oldUrl = p ? p.photo_url : null;

  // Si l'ancienne photo principale n'est pas déjà sauvegardée comme document, on la conserve avant de la remplacer
  if (oldUrl && oldUrl !== url) {
    const { data: existingDocs } = await sb.from("documents_personne").select("id, fichier_url").eq("personne_id", personneId).eq("type_document", "photo");
    const alreadySaved = (existingDocs || []).some((d) => d.fichier_url === oldUrl);
    if (!alreadySaved) {
      await sb.from("documents_personne").insert({
        personne_id: personneId,
        type_document: "photo",
        categorie_photo: "autre",
        libelle: "Ancienne photo trombi",
        fichier_url: oldUrl,
      });
    }
  }

  const { error } = await sb.from("personnes").update({ photo_url: url, updated_at: new Date().toISOString() }).eq("id", personneId);
  if (error) { alert("Erreur : " + error.message); return; }
  await loadPersonnes();
  await openFicheModal(personneId);
}

async function quickDeletePersonne(id) {
  const p = state.personnes.find((x) => x.id === id);
  const nomComplet = p ? `${p.prenom} ${p.nom}` : "cette personne";
  if (!confirm(`Supprimer définitivement ${nomComplet} (et ses documents/photos) ?`)) return;
  const { error } = await sb.from("personnes").delete().eq("id", id);
  if (error) { alert("Erreur : " + error.message); return; }
  await loadPersonnes();
}
document.getElementById("search-personnes").addEventListener("input", renderPersonnesGrid);
document.getElementById("search-nom").addEventListener("input", renderPersonnesGrid);
document.getElementById("btn-new-personne").addEventListener("click", () => openPersonneModal(null));

function correspondNom(p, brut) {
  const q = normDoublon(brut);
  if (!q) return true;
  const nomComplet = normDoublon((p.prenom || "") + " " + (p.nom || ""));
  if (q.split(" ").every((m) => nomComplet.includes(m))) return true;
  const chiffres = (brut || "").replace(/\D/g, "");
  if (chiffres.length >= 6 && (p.telephone || "").replace(/\D/g, "").includes(chiffres.replace(/^0/, ""))) return true;
  if (q.length >= 4 && q.includes("@") && normDoublon(p.email).includes(q)) return true;
  if (q.length >= 4 && /[a-z]/.test(q) && normDoublon(p.email).split("@")[0].includes(q.replace(/ /g, ""))) return true;
  return false;
}
function afficherInfoRechercheNom(brut, trouves) {
  const zone = document.getElementById("search-nom-info");
  if (!zone) return;
  const q = normDoublon(brut);
  if (!q) { zone.innerHTML = ""; return; }
  if (!trouves.length) {
    zone.innerHTML = `<span style="color:var(--text-muted);">Personne à ce nom dans la base.</span> <button type="button" class="btn" style="margin-left:6px; padding:4px 10px; font-size:12px;" onclick="creerFicheDepuisRecherche()">+ Créer la fiche « ${esc(brut.trim())} »</button>`;
    return;
  }
  const parNom = {};
  trouves.forEach((p) => { const k = normDoublon((p.prenom || "") + " " + (p.nom || "")); parNom[k] = (parNom[k] || 0) + 1; });
  const doubles = Object.values(parNom).filter((n) => n > 1).length;
  zone.innerHTML = `<span style="color:var(--text-muted);">${trouves.length} fiche(s) trouvée(s).</span>` +
    (doubles ? ` <span style="color:#f59e0b; font-weight:600;">⚠ Plusieurs fiches au même nom : vérifiez-les ou cliquez sur « Rassembler les doublons ».</span>` : "");
}
async function creerFicheDepuisRecherche() {
  const brut = ((document.getElementById("search-nom") || {}).value || "").trim();
  await openPersonneModal(null);
  if (!brut || /@|\d{4,}/.test(brut)) return;
  const mots = brut.split(/\s+/);
  const fp = document.getElementById("f-prenom"), fn = document.getElementById("f-nom");
  if (fp && !fp.value) fp.value = mots[0];
  if (fn && !fn.value && mots.length > 1) fn.value = mots.slice(1).join(" ");
}
["tri-personnes", "genre-personnes"].forEach((id) => document.getElementById(id).addEventListener("change", renderPersonnesGrid));
["lieu-personnes", "annee-entree-personnes"].forEach((id) => document.getElementById(id).addEventListener("input", renderPersonnesGrid));

document.getElementById("btn-recherche-intelligente-personnes").addEventListener("click", async () => {
  const input = document.getElementById("search-personnes");
  const mot = input.value.trim().toLowerCase();
  const status = document.getElementById("recherche-intelligente-personnes-status");
  if (!mot) { status.textContent = "Tape d'abord un nom, une profession ou une particularité."; return; }

  status.innerHTML = `<span class="spinner"></span> Recherche des mots liés à "${esc(mot)}"...`;
  try {
    const resultats = await callExtractPdtApi({ type: "elargir_mot_cle", texte: mot });
    const mots = (resultats[0] && resultats[0].mots) ? resultats[0].mots.map((m) => m.toLowerCase()) : [mot];
    state.motsRechercheIntelligentePersonnes = mots;
    state.derniereRechercheIntelligentePersonnesMot = mot;
    status.textContent = `Recherche étendue à : ${mots.join(", ")}`;
    renderPersonnesGrid();
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

// ==========================================================
// DOUBLONS : même personne inscrite plusieurs fois
// (même nom + prénom, ou même téléphone, ou même email)
// La fiche fusionnée garde la photo la plus récente pour le trombi,
// les anciennes photos datées dans sa galerie, et la date de la toute première demande.
// ==========================================================
function normaliserNomComplet(p) {
  const enlever = (s) => (s || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[\s\-']+/g, " ");
  return `${enlever(p.nom)}|${enlever(p.prenom)}`;
}
function cleTelephone(t) {
  const c = String(t || "").replace(/\D/g, "");
  return c.length >= 9 ? c.slice(-9) : "";
}
function trouverGroupesDoublons() {
  const parent = {};
  const racine = (id) => { while (parent[id] !== id) { parent[id] = parent[parent[id]]; id = parent[id]; } return id; };
  const unir = (a, b) => { parent[racine(a)] = racine(b); };
  const vus = {};
  const raisons = {};
  state.personnes.forEach((p) => { parent[p.id] = p.id; });
  state.personnes.forEach((p) => {
    const cles = [];
    if (p.nom || p.prenom) cles.push(["nom", "n:" + normaliserNomComplet(p)]);
    // Même téléphone ou même email : seulement si le prénom est le même.
    // Frères, sœurs et jumeaux inscrits avec le téléphone d'un parent ne sont donc jamais rapprochés.
    const prenomCle = (p.prenom || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s\-']+/g, " ");
    const t = cleTelephone(p.telephone); if (t && prenomCle) cles.push(["tél", "t:" + t + "|" + prenomCle]);
    // Même email : souvent l'adresse d'une agence ou d'un proche qui inscrit plusieurs personnes.
    // On ne rapproche que si le téléphone ne contredit pas (même téléphone ou pas de téléphone).
    const e = (p.email || "").trim().toLowerCase(); if (e.includes("@")) cles.push(["email", "e:" + e + "|" + (t || "?") + "|" + prenomCle]);
    cles.forEach(([raison, c]) => {
      if (vus[c]) { unir(p.id, vus[c]); raisons[p.id] = (raisons[p.id] || new Set()).add(raison); raisons[vus[c]] = (raisons[vus[c]] || new Set()).add(raison); }
      else vus[c] = p.id;
    });
  });
  const groupes = {};
  state.personnes.forEach((p) => { const r = racine(p.id); (groupes[r] = groupes[r] || []).push(p); });
  const ignores = lireDoublonsIgnores();
  return Object.values(groupes).filter((g) => g.length > 1 && !ignores.has(cleGroupe(g))).map((g) => {
    const r = new Set(); g.forEach((p) => (raisons[p.id] || []).forEach((x) => r.add(x)));
    g.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
    return Object.assign(g, { raisons: [...r], memeNom: new Set(g.map(normaliserNomComplet)).size === 1 });
  });
}
// Groupes marqués « personnes différentes » : on ne les propose plus
function cleGroupe(g) { return g.map((p) => p.id).sort().join(","); }
function lireDoublonsIgnores() {
  try { return new Set(JSON.parse(localStorage.getItem("casting-doublons-ignores") || "[]")); } catch (e) { return new Set(); }
}
function ignorerGroupeDoublons(gIdx) {
  const g = state.groupesDoublons[gIdx];
  const s = lireDoublonsIgnores(); s.add(cleGroupe(g));
  try { localStorage.setItem("casting-doublons-ignores", JSON.stringify([...s])); } catch (e) {}
  renderDoublonsReview(trouverGroupesDoublons());
  majBoutonDoublons();
}
function dateFr(d) { return d ? new Date(d).toLocaleDateString("fr-FR") : "?"; }
// La photo la plus récente : année de la photo d'abord, puis date d'arrivée de la fiche
function ficheAvecPhotoLaPlusRecente(groupe) {
  const avecPhoto = groupe.filter((p) => p.photo_url);
  if (!avecPhoto.length) return groupe[groupe.length - 1];
  return avecPhoto.slice().sort((a, b) => (Number(b.photo_annee) || 0) - (Number(a.photo_annee) || 0) || String(b.created_at || "").localeCompare(String(a.created_at || "")))[0];
}
function majBoutonDoublons() {
  const b = document.getElementById("btn-detecter-doublons");
  if (!b) return;
  const n = trouverGroupesDoublons().length;
  b.textContent = n ? `Rassembler les doublons (${n})` : "Rassembler les doublons";
}

document.getElementById("btn-detecter-doublons").addEventListener("click", () => {
  const c = document.getElementById("doublons-review");
  if (c.style.display === "block" && c.dataset.ouvert === "1") { c.style.display = "none"; c.dataset.ouvert = ""; return; }
  renderDoublonsReview(trouverGroupesDoublons());
});

// ==========================================================
// Dater les photos des anciennes fiches (« Année inconnue »)
// L'année vient de la date de prise de vue enregistrée dans la photo (EXIF),
// sinon de la date à laquelle la fiche a été saisie. Rien n'est changé sans validation.
// ==========================================================
function personnesSansAnneePhoto() {
  return (state.personnes || []).filter((p) => p.photo_url && !p.photo_annee);
}
function majBoutonDaterPhotos() {
  const b = document.getElementById("btn-dater-photos");
  if (!b) return;
  const n = personnesSansAnneePhoto().length;
  b.style.display = n ? "" : "none";
  b.textContent = `Dater les photos sans année (${n})`;
}
async function lireAnneeExif(url) {
  try {
    const rep = await fetch(url, { headers: { Range: "bytes=0-262143" } });
    if (!rep.ok && rep.status !== 206) return null;
    const octets = new Uint8Array(await rep.arrayBuffer()).slice(0, 262144);
    let texte = "";
    for (let i = 0; i < octets.length; i++) texte += String.fromCharCode(octets[i]);
    const anneeMax = new Date().getFullYear();
    const dates = [...texte.matchAll(/((?:19|20)\d{2}):([01]\d):([0-3]\d) [0-2]\d:[0-5]\d:[0-5]\d/g)]
      .map((m) => Number(m[1]))
      .filter((a) => a >= 1995 && a <= anneeMax);
    return dates.length ? Math.min(...dates) : null; // la plus ancienne = prise de vue (les autres = retouches)
  } catch (e) {
    return null;
  }
}
async function ouvrirDaterPhotos() {
  const c = document.getElementById("dater-photos-review");
  if (c.style.display === "block") { c.style.display = "none"; return; }
  const liste = personnesSansAnneePhoto();
  c.style.display = "block";
  if (!liste.length) { c.innerHTML = `<div class="card" style="padding:12px;">Toutes les photos ont une année.</div>`; return; }
  c.innerHTML = `<div class="card" style="padding:12px;"><span class="spinner"></span> Lecture des photos : 0 sur ${liste.length}...</div>`;
  const propositions = [];
  let fait = 0;
  const file = liste.slice();
  const travailleur = async () => {
    while (file.length) {
      const p = file.shift();
      const exif = await lireAnneeExif(p.photo_url);
      const saisie = p.created_at ? new Date(p.created_at).getFullYear() : null;
      propositions.push({ p, annee: exif || saisie, source: exif ? "date de la photo" : saisie ? "date de saisie de la fiche" : "" });
      fait++;
      const s = c.querySelector(".card");
      if (s) s.innerHTML = `<span class="spinner"></span> Lecture des photos : ${fait} sur ${liste.length}...`;
    }
  };
  await Promise.all([travailleur(), travailleur(), travailleur(), travailleur()]);
  propositions.sort((a, b) => `${a.p.nom} ${a.p.prenom}`.localeCompare(`${b.p.nom} ${b.p.prenom}`));
  state.propositionsDates = propositions;
  const nbExif = propositions.filter((x) => x.source === "date de la photo").length;
  c.innerHTML = `
    <div class="card" style="padding:12px;">
      <div style="font-weight:700; margin-bottom:4px;">${propositions.length} fiche(s) avec une photo sans année</div>
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:10px;">Année trouvée dans la photo elle-même pour ${nbExif} fiche(s) ; pour les autres, l'appli propose l'année où la fiche a été saisie. Vérifie, corrige si besoin, décoche celles à ne pas dater, puis enregistre.</div>
      <div style="max-height:420px; overflow:auto;">
        <table style="width:100%; font-size:13px; border-collapse:collapse;">
          <thead><tr><th><input type="checkbox" id="dater-tout" checked></th><th></th><th style="text-align:left;">Nom</th><th>Année proposée</th><th style="text-align:left;">D'après</th></tr></thead>
          <tbody>
            ${propositions.map((x, i) => `
              <tr style="border-top:1px solid var(--border);">
                <td style="text-align:center;"><input type="checkbox" class="dater-check" data-idx="${i}" ${x.annee ? "checked" : ""}></td>
                <td><img src="${esc(x.p.photo_url)}" alt="" style="width:36px; height:48px; object-fit:cover; border-radius:4px;"></td>
                <td>${esc(x.p.prenom || "")} ${esc(x.p.nom || "")}</td>
                <td style="text-align:center;"><input type="number" class="dater-annee" data-idx="${i}" value="${x.annee || ""}" min="1990" max="2100" style="width:80px;"></td>
                <td style="color:${x.source === "date de la photo" ? "var(--accent)" : "var(--text-muted)"};">${esc(x.source || "—")}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
      <div style="margin-top:10px; display:flex; gap:8px; align-items:center;">
        <button type="button" class="btn" id="btn-dater-enregistrer">Enregistrer les années cochées</button>
        <button type="button" class="btn secondary" id="btn-dater-fermer">Fermer</button>
        <span id="dater-status" style="font-size:13px; color:var(--text-muted);"></span>
      </div>
    </div>`;
  document.getElementById("dater-tout").addEventListener("change", (e) => {
    document.querySelectorAll(".dater-check").forEach((cb) => { cb.checked = e.target.checked; });
  });
  document.getElementById("btn-dater-fermer").addEventListener("click", () => { c.style.display = "none"; });
  document.getElementById("btn-dater-enregistrer").addEventListener("click", enregistrerDatesPhotos);
}
async function enregistrerDatesPhotos() {
  const status = document.getElementById("dater-status");
  const lignes = Array.from(document.querySelectorAll(".dater-check:checked")).map((cb) => {
    const i = Number(cb.dataset.idx);
    const annee = Number(document.querySelector(`.dater-annee[data-idx="${i}"]`).value);
    return { p: state.propositionsDates[i].p, annee };
  }).filter((l) => l.annee >= 1990 && l.annee <= 2100);
  if (!lignes.length) { status.textContent = "Aucune année valide cochée."; return; }
  let ok = 0;
  for (const l of lignes) {
    status.innerHTML = `<span class="spinner"></span> Enregistrement ${ok + 1} sur ${lignes.length}...`;
    const { error } = await sb.from("personnes").update({ photo_annee: l.annee }).eq("id", l.p.id);
    if (!error) { l.p.photo_annee = l.annee; ok++; }
  }
  status.textContent = `${ok} fiche(s) datée(s).`;
  renderPersonnesGrid();
  majBoutonDaterPhotos();
  setTimeout(() => { document.getElementById("dater-photos-review").style.display = "none"; }, 1500);
}
document.getElementById("btn-dater-photos").addEventListener("click", ouvrirDaterPhotos);

function renderDoublonsReview(groupes) {
  const container = document.getElementById("doublons-review");
  container.style.display = "block";
  container.dataset.ouvert = "1";
  state.groupesDoublons = groupes;
  if (!groupes.length) {
    container.innerHTML = `<div class="filter-panel">Aucun doublon : chaque personne n'a qu'une fiche.</div>`;
    return;
  }
  container.innerHTML = `
    <div class="filter-panel">
      <div style="font-weight:700; margin-bottom:6px;">${groupes.length} personne(s) inscrite(s) plusieurs fois</div>
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:10px;">En rassemblant, l'appli garde une seule fiche : la photo la plus récente devient la photo du trombi, les anciennes photos restent dans la galerie avec leur date (pour voir l'évolution), et la fiche garde la date de la toute première demande. Coordonnées, documents, CV et rôles attribués sont regroupés, rien n'est perdu.</div>
      ${groupes.some((g) => g.memeNom) ? `<button type="button" class="btn" id="btn-fusion-tout" style="margin-bottom:6px;" onclick="fusionnerTousLesDoublons()">${(() => { const n = groupes.filter((g) => g.memeNom).length; return n > 1 ? `Rassembler automatiquement les ${n} personnes au même nom` : "Rassembler automatiquement la personne au même nom"; })()}</button>` : ""}
      ${groupes.some((g) => !g.memeNom) ? `<div style="font-size:12px; color:#E0A030; margin-bottom:12px;">${groupes.filter((g) => !g.memeNom).length} groupe(s) aux noms différents mais même téléphone ou email : à vérifier un par un (frères et sœurs avec le téléphone d'un parent, par exemple).</div>` : ""}
      <div id="fusion-statut" style="font-size:13px; margin-bottom:10px;"></div>
      ${groupes.map((groupe, gIdx) => {
        const recente = ficheAvecPhotoLaPlusRecente(groupe);
        return `
        <div style="border:1px solid var(--border); border-radius:8px; padding:12px; margin-bottom:14px;">
          <div style="font-weight:700;">${esc(recente.prenom)} ${esc(recente.nom)} — ${groupe.length} fiches</div>
          ${groupe.memeNom ? "" : `<div style="font-size:12px; color:#E0A030;">Noms différents : vérifiez que c'est bien la même personne avant de rassembler.</div>`}
          <div style="font-size:12px; color:var(--text-muted); margin-bottom:8px;">Repérées par : ${groupe.raisons.map((r) => r === "nom" ? "même nom" : r === "tél" ? "même téléphone" : "même email").join(", ")} · première demande le ${dateFr(groupe[0].created_at)}</div>
          <div style="display:flex; gap:12px; flex-wrap:wrap;">
            ${groupe.map((p, pIdx) => `
              <div style="width:150px; border:1px solid ${p === recente ? "var(--accent)" : "var(--border)"}; border-radius:6px; padding:8px; text-align:center;">
                ${p.photo_url ? `<img src="${esc(p.photo_url)}" style="width:100%; aspect-ratio:3/4; object-fit:contain; background:var(--surface-2); border-radius:4px;">` : `<div style="width:100%; aspect-ratio:3/4; background:var(--surface-2); border-radius:4px;"></div>`}
                <div style="font-size:12px; font-weight:700; margin-top:4px;">${esc(p.prenom)} ${esc(p.nom)}</div>
                <div style="font-size:11px; font-weight:700; color:${p.photo_annee ? "var(--accent)" : "var(--text-muted)"};">${p.photo_annee ? "Photo " + p.photo_annee : "Année inconnue"}</div>
                <div style="font-size:11px; color:var(--text-muted);">${p.telephone ? esc(p.telephone) : "(pas de tél)"}</div>
                <div style="font-size:10px; color:var(--text-muted);">Arrivée le ${dateFr(p.created_at)}</div>
                ${p === recente ? `<div style="font-size:10px; color:var(--accent); margin-top:4px;">Photo la plus récente</div>` : ""}
                <button type="button" class="btn secondary" style="font-size:11px; margin-top:6px; width:100%;" onclick="fusionnerDoublons(${gIdx}, ${pIdx})">Garder cette photo</button>
              </div>
            `).join("")}
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
            <button type="button" class="btn secondary" style="font-size:12px;" onclick="ignorerGroupeDoublons(${gIdx})">Garder les deux fiches (personnes différentes)</button>
            <button type="button" class="btn" style="font-size:12px;" onclick="fusionnerDoublons(${gIdx}, -1)">Rassembler (photo la plus récente)</button>
          </div>
        </div>`;
      }).join("")}
    </div>
  `;
}

// Fusionne un groupe. idxPhoto = fiche dont la photo devient la photo du trombi (-1 : la plus récente)
async function fusionnerGroupe(groupe, idxPhoto) {
  const parAnciennete = groupe.slice().sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  const plusRecentes = parAnciennete.slice().reverse();
  const choix = idxPhoto >= 0 ? groupe[idxPhoto] : ficheAvecPhotoLaPlusRecente(groupe);
  const primaire = choix;
  const autres = groupe.filter((p) => p !== primaire);

  const champsAFusionner = ["telephone", "email", "adresse", "age", "taille_cm", "poids_kg", "pointure", "tour_taille", "tour_poitrine",
    "couleur_yeux", "couleur_cheveux", "morphologie", "genre", "date_naissance",
    "metier", "competences_particulieres", "signes_particuliers", "permis_conduire", "types_permis", "langues",
    "lien_instagram", "lien_showreel", "lien_site_web", "agence", "experience_parcours", "iban", "bic",
    "lieu_naissance", "nationalite", "num_secu_sociale", "situation_familiale", "nb_enfants_charge",
    "nom_jeune_fille", "centre_secu_sociale", "personne_a_prevenir", "parent_nom", "parent_prenom",
    "parent_telephone", "parent_email", "parent_profession", "parent_notes"];
  const vide = (v) => v === null || v === undefined || v === "" || v === false;
  const maj = {};
  // Les informations les plus récentes priment (mensurations, téléphone qui a changé…)
  for (const champ of champsAFusionner) {
    if (!(champ in primaire) && !groupe.some((g) => champ in g)) continue;
    const src = vide(primaire[champ]) ? plusRecentes.find((a) => !vide(a[champ])) : null;
    if (src) maj[champ] = src[champ];
  }
  const types = new Set(groupe.map((p) => p.type_personne));
  if (types.size > 1) maj.type_personne = "comedien_figurant";
  const notes = parAnciennete.map((a) => a.notes).filter(Boolean);
  // Anciennes coordonnées gardées dans les notes
  const telP = cleTelephone(maj.telephone || primaire.telephone), mailP = String(maj.email || primaire.email || "").toLowerCase();
  const anciens = [];
  autres.forEach((a) => {
    if (a.telephone && cleTelephone(a.telephone) !== telP) anciens.push("Ancien téléphone : " + a.telephone);
    if (a.email && a.email.toLowerCase() !== mailP) anciens.push("Ancien email : " + a.email);
  });
  if (anciens.length) notes.push([...new Set(anciens)].join("\n"));
  const notesJ = [...new Set(notes)].join("\n---\n");
  if (notesJ && notesJ !== (primaire.notes || "")) maj.notes = notesJ;
  // Date de la toute première demande
  if (parAnciennete[0] !== primaire && parAnciennete[0].created_at) maj.created_at = parAnciennete[0].created_at;
  maj.updated_at = new Date().toISOString();

  const { data: docsExistants } = await sb.from("documents_personne").select("id, fichier_url, personne_id").in("personne_id", groupe.map((p) => p.id));
  const cle = (u) => { const c = cheminDepuisUrl(u); return c ? c.cle : (u || ""); };
  const urlsExistantes = new Set((docsExistants || []).map((d) => cle(d.fichier_url)));

  const { error: errMaj } = await sb.from("personnes").update(maj).eq("id", primaire.id);
  if (errMaj) throw errMaj;

  for (const autre of autres) {
    if (autre.photo_url && cle(autre.photo_url) !== cle(primaire.photo_url) && !urlsExistantes.has(cle(autre.photo_url))) {
      const premiere = autre === parAnciennete[0];
      await sb.from("documents_personne").insert({
        personne_id: primaire.id,
        type_document: "photo",
        categorie_photo: "portrait",
        annee_photo: autre.photo_annee || (autre.created_at ? new Date(autre.created_at).getFullYear() : null),
        libelle: `Photo envoyée le ${dateFr(autre.created_at)}${premiere ? " (première demande)" : ""}`,
        fichier_url: autre.photo_url,
      });
    }
    await sb.from("documents_personne").update({ personne_id: primaire.id }).eq("personne_id", autre.id);
    await sb.from("depouillement_roles").update({ personne_id: primaire.id }).eq("personne_id", autre.id);
    const { error } = await sb.from("personnes").delete().eq("id", autre.id);
    if (error) throw error;
  }
}

async function fusionnerDoublons(groupeIdx, idxPhoto) {
  const groupe = state.groupesDoublons[groupeIdx];
  const choix = idxPhoto >= 0 ? groupe[idxPhoto] : ficheAvecPhotoLaPlusRecente(groupe);
  if (!confirm(`Rassembler les ${groupe.length} fiches de ${choix.prenom} ${choix.nom} en une seule ?\n\nPhoto du trombi : ${choix.photo_annee || "année inconnue"}. Les autres photos restent dans la galerie avec leur date.`)) return;
  try {
    await fusionnerGroupe(groupe, idxPhoto);
  } catch (err) { alert("Erreur pendant la fusion : " + (err.message || err)); }
  await loadPersonnes();
  renderDoublonsReview(trouverGroupesDoublons());
}

async function fusionnerTousLesDoublons() {
  // Seulement les fiches au nom identique : un même téléphone peut être celui d'un parent de plusieurs enfants
  const groupes = (state.groupesDoublons || []).filter((g) => g.memeNom);
  if (!groupes.length) return;
  if (!confirm(`Rassembler automatiquement les ${groupes.length} personnes en double ?\n\nPour chacune : la photo la plus récente devient la photo du trombi, les anciennes restent dans la galerie avec leur date, et la fiche garde la date de la première demande.`)) return;
  const statut = document.getElementById("fusion-statut");
  const bouton = document.getElementById("btn-fusion-tout");
  if (bouton) bouton.disabled = true;
  let ok = 0, ko = 0;
  for (let i = 0; i < groupes.length; i++) {
    if (statut) statut.innerHTML = `<span class="spinner"></span> ${i + 1} / ${groupes.length}…`;
    try { await fusionnerGroupe(groupes[i], -1); ok++; } catch (e) { console.error(e); ko++; }
  }
  await loadPersonnes();
  renderDoublonsReview(trouverGroupesDoublons());
  const s2 = document.getElementById("fusion-statut");
  if (s2) s2.innerHTML = `<b>${ok} personne(s) rassemblée(s).</b>${ko ? ` ${ko} erreur(s), réessayez.` : ""}`;
}

// ==========================================================
// IMPORT EN MASSE DEPUIS DES PHOTOS (nom de fichier structuré, sans analyse d'image)
// ==========================================================
document.getElementById("btn-import-masse").addEventListener("click", () => {
  document.getElementById("import-masse-input").click();
});

document.getElementById("import-masse-input").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  const status = document.getElementById("import-masse-status");
  const TAILLE_PAQUET = 50;
  const nbPaquets = Math.ceil(files.length / TAILLE_PAQUET);
  let resultatsComplets = [];

  for (let p = 0; p < nbPaquets; p++) {
    const debut = p * TAILLE_PAQUET;
    const fin = Math.min(debut + TAILLE_PAQUET, files.length);
    const paquetFiles = files.slice(debut, fin);
    status.innerHTML = `<span class="spinner"></span> Lecture des noms de fichiers : ${debut + 1} à ${fin} sur ${files.length}...`;

    const texte = paquetFiles.map((f, i) => `${i} | ${f.name}`).join("\n");
    try {
      const resultats = await callExtractPdtApi({ type: "import_photos_masse", texte });
      resultats.forEach((r) => {
        const idx = Number(r.numero);
        const file = paquetFiles[idx];
        if (file) resultatsComplets.push({ file, ...r });
      });
    } catch (err) {
      status.textContent = "Erreur : " + err.message;
      return;
    }
  }

  status.textContent = `${resultatsComplets.length} fiche(s) détectée(s) sur ${files.length} photo(s). Vérifie ci-dessous avant d'importer.`;
  state.importMasseResultats = resultatsComplets;
  renderImportMasseReview(resultatsComplets);
  e.target.value = ""; // permet de resélectionner les mêmes fichiers si besoin
});

function renderImportMasseReview(resultats) {
  const container = document.getElementById("import-masse-review");
  if (!resultats.length) { container.style.display = "none"; return; }
  container.style.display = "block";

  function trouverDoublon(nom, prenom) {
    const n = (nom || "").trim().toLowerCase();
    const pr = (prenom || "").trim().toLowerCase();
    return state.personnes.find((x) => (x.nom || "").trim().toLowerCase() === n && (x.prenom || "").trim().toLowerCase() === pr);
  }

  container.innerHTML = `
    <div class="filter-panel">
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:8px;">Vérifie la liste avant d'importer. Si une fiche du même nom+prénom existe déjà (ex: créée via l'import de mails), la photo sera automatiquement rattachée à cette fiche existante au lieu d'en créer une nouvelle.</div>
      <div style="max-height:400px; overflow-y:auto;">
        <table class="role-table">
          <thead><tr><th><input type="checkbox" id="import-masse-check-all" checked></th><th>Photo</th><th>Nom</th><th>Prénom</th><th>Type</th><th>Genre</th><th>Âge</th><th>Taille</th><th>Tél</th><th>Email</th><th>Année</th><th>Statut</th></tr></thead>
          <tbody>
            ${resultats.map((r, i) => {
              const doublon = trouverDoublon(r.nom, r.prenom);
              return `
              <tr>
                <td><input type="checkbox" class="import-masse-row-check" data-idx="${i}" checked></td>
                <td><img class="thumb" src="${URL.createObjectURL(r.file)}" style="width:40px;height:50px;object-fit:cover;border-radius:4px;"></td>
                <td>${esc(r.nom)}</td>
                <td>${esc(r.prenom)}</td>
                <td>${esc(r.type_personne)}</td>
                <td>${esc(r.genre)}</td>
                <td>${r.age ?? ""}</td>
                <td>${r.taille_cm ?? ""}</td>
                <td>${esc(r.telephone)}</td>
                <td style="max-width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(r.email)}</td>
                <td>${r.photo_annee ?? ""}</td>
                <td>${doublon ? "Photo à rattacher à la fiche existante" : "Nouvelle fiche"}</td>
              </tr>
            `;
            }).join("")}
          </tbody>
        </table>
      </div>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:10px;">
        <button class="btn secondary" id="btn-import-masse-annuler">Annuler</button>
        <button class="btn" id="btn-import-masse-confirmer">Importer les fiches sélectionnées</button>
      </div>
    </div>
  `;
  document.getElementById("import-masse-check-all").addEventListener("change", (e) => {
    document.querySelectorAll(".import-masse-row-check").forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById("btn-import-masse-annuler").addEventListener("click", () => { container.style.display = "none"; container.innerHTML = ""; });
  document.getElementById("btn-import-masse-confirmer").addEventListener("click", lancerImportMasse);
}

async function lancerImportMasse() {
  const resultats = state.importMasseResultats || [];
  const selectionnes = Array.from(document.querySelectorAll(".import-masse-row-check:checked")).map((c) => resultats[Number(c.dataset.idx)]);
  if (!selectionnes.length) { alert("Sélectionne au moins une fiche."); return; }

  const status = document.getElementById("import-masse-status");
  const btn = document.getElementById("btn-import-masse-confirmer");
  btn.disabled = true;
  let reussies = 0;
  let rattachees = 0;
  let echecs = 0;

  for (let i = 0; i < selectionnes.length; i++) {
    const r = selectionnes[i];
    status.innerHTML = `<span class="spinner"></span> Import en cours : ${i + 1} sur ${selectionnes.length} (${reussies + rattachees} traitée(s), ${echecs} échec(s))...`;
    try {
      const photo_url = await uploadToStorage(r.file, "photos");
      const nomNorm = (r.nom || "").trim().toLowerCase();
      const prenomNorm = (r.prenom || "").trim().toLowerCase();
      const fichExistante = state.personnes.find((x) => (x.nom || "").trim().toLowerCase() === nomNorm && (x.prenom || "").trim().toLowerCase() === prenomNorm);

      if (fichExistante) {
        // Fiche déjà créée (ex: via import de mails) : on y rattache la photo, en complétant
        // seulement les champs encore vides pour ne pas écraser des infos déjà corrigées.
        const maj = { photo_url };
        if (!fichExistante.age && r.age) maj.age = r.age;
        if (!fichExistante.taille_cm && r.taille_cm) maj.taille_cm = r.taille_cm;
        if (!fichExistante.telephone && r.telephone) maj.telephone = r.telephone;
        if (!fichExistante.email && r.email) maj.email = r.email;
        if (!fichExistante.photo_annee && r.photo_annee) maj.photo_annee = r.photo_annee;
        if (!fichExistante.genre && r.genre) maj.genre = r.genre;
        if (!fichExistante.adresse && r.adresse) maj.adresse = r.adresse;
        await sb.from("personnes").update(maj).eq("id", fichExistante.id);
        Object.assign(fichExistante, maj);
        rattachees++;
      } else {
        await sb.from("personnes").insert({
          nom: r.nom || "",
          prenom: r.prenom || "",
          type_personne: ["comedien", "figurant", "comedien_figurant"].includes(r.type_personne) ? r.type_personne : "figurant",
          genre: ["Homme", "Femme", "Enfant"].includes(r.genre) ? r.genre : null,
          age: r.age || null,
          taille_cm: r.taille_cm || null,
          telephone: r.telephone || null,
          email: r.email || null,
          photo_url,
          photo_annee: r.photo_annee || null,
          adresse: r.adresse || null,
          notes: r.notes || null,
        });
        reussies++;
      }
    } catch (err) {
      console.error("Erreur import", r.file.name, err);
      echecs++;
    }
  }

  status.textContent = `Import terminé : ${reussies} nouvelle(s) fiche(s) créée(s), ${rattachees} photo(s) rattachée(s) à une fiche existante, ${echecs} échec(s).`;
  document.getElementById("import-masse-review").style.display = "none";
  document.getElementById("import-masse-review").innerHTML = "";
  state.importMasseResultats = [];
  await loadPersonnes();
}

// ==========================================================
// IMPORT EN MASSE DEPUIS DES MAILS COLLÉS
// ==========================================================
document.getElementById("btn-import-mails-masse").addEventListener("click", () => {
  openModal(`
    <span class="close-x" onclick="closeModalAvecConfirmation()">×</span>
    <h2>Import en masse depuis des mails collés</h2>
    <p style="font-size:13px; color:var(--text-muted);">Pour chaque personne : colle le texte de son mail, glisse sa photo et son CV, et indique la date du mail (sert à dater sa photo si le nom de fichier ne le dit pas déjà). Clique <strong>"+ Ajouter une autre personne"</strong> pour enchaîner sans tout analyser à chaque fois, puis <strong>"Analyser tout"</strong> une fois que tu as fini.</p>
    <div style="display:flex; align-items:center; gap:10px; background:var(--surface); border:1px solid var(--accent); border-radius:8px; padding:10px 12px; margin-bottom:14px;">
      <label style="font-size:13px; white-space:nowrap;"><strong>Année du lot</strong> (si tous ces mails datent de la même année) :</label>
      <input type="number" id="annee-mail-globale" placeholder="ex 2024" min="1990" max="2100" style="width:90px;">
      <span style="font-size:12px; color:var(--text-muted);">S'applique automatiquement à chaque personne ajoutée — modifiable individuellement si besoin.</span>
    </div>
    <div id="mails-blocs-container"></div>
    <button type="button" class="btn secondary" id="btn-ajouter-bloc-mail" style="margin-bottom:10px;">+ Ajouter une autre personne</button>
    <div id="mails-masse-status" style="font-size:12px; color:var(--text-muted); margin-top:4px;"></div>
    <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:14px;">
      <button class="btn secondary" onclick="closeModalAvecConfirmation()">Annuler</button>
      <button class="btn" id="btn-analyser-mails-masse">Analyser tout</button>
    </div>
  `);
  ajouterBlocMail();
  document.getElementById("btn-ajouter-bloc-mail").addEventListener("click", ajouterBlocMail);
  document.getElementById("btn-analyser-mails-masse").addEventListener("click", analyserMailsMasse);
  document.getElementById("annee-mail-globale").addEventListener("input", (e) => {
    const val = e.target.value;
    document.querySelectorAll(".bloc-date-mail").forEach((champ) => { champ.value = val; });
  });
});

let compteurBlocMail = 0;
function ajouterBlocMail() {
  compteurBlocMail++;
  const container = document.getElementById("mails-blocs-container");
  const div = document.createElement("div");
  div.className = "bloc-mail-perso";
  div.style = "border:1px solid var(--border); border-radius:8px; padding:12px; margin-bottom:12px;";
  div.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
      <strong>Personne ${compteurBlocMail}</strong>
      <button type="button" class="btn-icon bloc-supprimer">Supprimer ce bloc</button>
    </div>
    <textarea class="bloc-texte-mail" placeholder="Colle ici le texte du mail de cette personne..." style="width:100%; min-height:90px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:8px; padding:8px;"></textarea>
    <div style="display:flex; gap:10px; margin-top:8px; flex-wrap:wrap;">
      <div style="flex:1; min-width:170px;">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:2px;">Photo(s) — glisse-en une ou plusieurs, ou clique ici puis Ctrl+V (Cmd+V) après avoir "copié l'image" dans le mail, sans rien enregistrer sur l'ordinateur</div>
        <div class="bloc-photo-collage" tabindex="0" style="border:1px dashed var(--border); border-radius:6px; padding:8px; text-align:center; font-size:11px; color:var(--text-muted); cursor:text; min-height:34px;">Clique ici puis Ctrl+V (ou glisse un ou plusieurs fichiers)</div>
        <div class="bloc-photos-liste" style="margin-top:4px; display:flex; flex-wrap:wrap; gap:4px;"></div>
        <input type="file" class="bloc-photo" accept="image/*" multiple style="display:none;">
      </div>
      <div style="flex:1; min-width:150px;">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:2px;">CV (facultatif — pas grave si tu ne l'as pas)</div>
        <div class="bloc-cv-zone" tabindex="0" style="border:1px dashed var(--border); border-radius:6px; padding:8px; text-align:center; font-size:11px; color:var(--text-muted); cursor:pointer; min-height:34px;">Glisse ici le CV (PDF) depuis le mail — ou clique pour le choisir</div>
        <input type="file" class="bloc-cv" accept=".pdf,application/pdf" style="display:none;">
        <button type="button" class="bloc-cv-retirer" style="display:none; background:none; border:none; color:var(--red); cursor:pointer; font-size:11px; padding:2px 0;">✕ Retirer ce CV</button>
      </div>
      <div style="min-width:110px;">
        <div style="font-size:11px; color:var(--text-muted); margin-bottom:2px;">Année du mail</div>
        <input type="number" class="bloc-date-mail" placeholder="ex 2026" min="1990" max="2100">
      </div>
    </div>
  `;
  container.appendChild(div);
  div.querySelector(".bloc-supprimer").addEventListener("click", () => div.remove());

  // Retirer le CV sélectionné par erreur
  const inputCv = div.querySelector(".bloc-cv");
  const btnRetirerCv = div.querySelector(".bloc-cv-retirer");
  const zoneCv = div.querySelector(".bloc-cv-zone");
  const texteZoneCv = zoneCv.textContent;
  const rafraichirCv = () => {
    const f = inputCv.files && inputCv.files[0];
    btnRetirerCv.style.display = f ? "block" : "none";
    zoneCv.textContent = f ? `✓ ${f.name}` : texteZoneCv;
    zoneCv.style.color = f ? "var(--accent)" : "var(--text-muted)";
    zoneCv.style.borderColor = f ? "var(--accent)" : "var(--border)";
  };
  // Met un fichier PDF dans la case CV (glisser-déposer ou collage, sans passer par le disque dur)
  const poserCv = (fichier) => {
    const dt = new DataTransfer();
    dt.items.add(fichier);
    inputCv.files = dt.files;
    rafraichirCv();
  };
  const estPdf = (f) => f && (f.type === "application/pdf" || /\.pdf$/i.test(f.name || ""));
  inputCv.addEventListener("change", rafraichirCv);
  btnRetirerCv.addEventListener("click", () => {
    inputCv.value = "";
    rafraichirCv();
  });
  zoneCv.addEventListener("click", () => inputCv.click());
  zoneCv.addEventListener("dragover", (e) => { e.preventDefault(); zoneCv.classList.add("dragover"); });
  zoneCv.addEventListener("dragleave", () => zoneCv.classList.remove("dragover"));
  zoneCv.addEventListener("drop", (e) => {
    e.preventDefault();
    zoneCv.classList.remove("dragover");
    const f = Array.from((e.dataTransfer && e.dataTransfer.files) || []).find(estPdf);
    if (f) poserCv(f);
    else zoneCv.textContent = "Ce fichier n'est pas un PDF — glisse le CV au format PDF.";
  });
  zoneCv.addEventListener("paste", (e) => {
    const items = e.clipboardData ? e.clipboardData.items : [];
    for (const item of items) {
      const f = item.getAsFile && item.getAsFile();
      if (estPdf(f)) { poserCv(f); e.preventDefault(); return; }
    }
  });

  // Reprend automatiquement l'année du lot déjà saisie en haut de la fenêtre, si elle existe
  const anneeGlobale = document.getElementById("annee-mail-globale");
  if (anneeGlobale && anneeGlobale.value) {
    div.querySelector(".bloc-date-mail").value = anneeGlobale.value;
  }

  // Collage/glisser-déposer d'une ou plusieurs images copiées depuis le mail, sans passer par le disque dur
  const zoneCollage = div.querySelector(".bloc-photo-collage");
  const inputPhoto = div.querySelector(".bloc-photo");
  let photosAccumulees = [];
  const listePhotos = div.querySelector(".bloc-photos-liste");
  const rafraichirAffichagePhotos = () => {
    if (!photosAccumulees.length) {
      zoneCollage.textContent = "Clique ici puis Ctrl+V (ou glisse un ou plusieurs fichiers)";
      zoneCollage.style.color = "var(--text-muted)";
      zoneCollage.style.borderColor = "var(--border)";
      listePhotos.innerHTML = "";
      inputPhoto.value = "";
      return;
    }
    zoneCollage.textContent = `✓ ${photosAccumulees.length} photo(s) ajoutée(s) — vérifie ci-dessous et retire celles en trop`;
    zoneCollage.style.color = "var(--accent)";
    zoneCollage.style.borderColor = "var(--accent)";
    listePhotos.innerHTML = photosAccumulees.map((f, i) => `
      <span style="display:inline-flex; align-items:center; gap:4px; background:var(--surface-2); border:1px solid var(--border); border-radius:5px; padding:2px 6px; font-size:11px;">
        ${esc(f.name || "image collée")}
        <button type="button" class="bloc-photo-retirer" data-photo-idx="${i}" style="background:none; border:none; color:var(--red); cursor:pointer; font-weight:700; padding:0 2px;">✕</button>
      </span>
    `).join("");
    listePhotos.querySelectorAll(".bloc-photo-retirer").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        photosAccumulees.splice(Number(btn.dataset.photoIdx), 1);
        rafraichirAffichagePhotos();
      });
    });
    const dt = new DataTransfer();
    photosAccumulees.forEach((f) => dt.items.add(f));
    inputPhoto.files = dt.files;
  };
  zoneCollage.addEventListener("click", () => zoneCollage.focus());
  zoneCollage.addEventListener("paste", (e) => {
    const items = e.clipboardData ? e.clipboardData.items : [];
    let trouve = false;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) { photosAccumulees.push(file); trouve = true; }
      }
    }
    if (trouve) { rafraichirAffichagePhotos(); e.preventDefault(); }
    else { zoneCollage.textContent = "Aucune image trouvée dans le presse-papier — vérifie que tu as bien fait \"Copier l'image\" (pas juste sélectionner le texte)."; }
  });
  zoneCollage.addEventListener("dragover", (e) => { e.preventDefault(); zoneCollage.classList.add("dragover"); });
  zoneCollage.addEventListener("dragleave", () => zoneCollage.classList.remove("dragover"));
  zoneCollage.addEventListener("drop", (e) => {
    e.preventDefault();
    zoneCollage.classList.remove("dragover");
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      Array.from(e.dataTransfer.files).forEach((f) => {
        if (estPdf(f)) poserCv(f); // un PDF glissé ici est un CV : on le range dans la case CV
        else photosAccumulees.push(f);
      });
      rafraichirAffichagePhotos();
    }
  });
  inputPhoto.addEventListener("change", () => {
    if (inputPhoto.files && inputPhoto.files.length) {
      photosAccumulees = Array.from(inputPhoto.files);
      rafraichirAffichagePhotos();
    }
  });

  // Quand on colle le texte du mail (Ctrl+V dans la zone de texte), si le mail copié contenait
  // aussi une ou plusieurs photos, on les récupère automatiquement en même temps que le texte —
  // pas besoin de les glisser séparément dans la case Photo.
  const zoneTexte = div.querySelector(".bloc-texte-mail");
  zoneTexte.addEventListener("paste", (e) => {
    const items = e.clipboardData ? e.clipboardData.items : [];
    let nbImagesTrouvees = 0;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) { photosAccumulees.push(file); nbImagesTrouvees++; }
      }
    }
    if (nbImagesTrouvees) {
      rafraichirAffichagePhotos();
      zoneCollage.textContent += ` (${nbImagesTrouvees} récupérée(s) automatiquement depuis le mail collé)`;
    }
    // Le texte se colle normalement dans le textarea (comportement par défaut du navigateur), inchangé.
  });
}

async function analyserMailsMasse() {
  const status = document.getElementById("mails-masse-status");
  const blocsEls = Array.from(document.querySelectorAll(".bloc-mail-perso"));
  const blocsData = blocsEls
    .map((el) => ({
      texte: el.querySelector(".bloc-texte-mail").value.trim(),
      photos: Array.from(el.querySelector(".bloc-photo").files || []),
      cv: el.querySelector(".bloc-cv").files[0] || null,
      dateMail: el.querySelector(".bloc-date-mail").value || null,
    }))
    .filter((b) => b.texte || b.photos.length || b.cv);

  if (!blocsData.length) { status.textContent = "Ajoute au moins une personne (texte, photo(s) ou CV)."; return; }

  const TAILLE_PAQUET = 8; // mails complets = plus de texte par ligne que les noms de fichiers, on réduit le lot
  const nbPaquets = Math.ceil(blocsData.length / TAILLE_PAQUET);
  let resultatsComplets = [];
  let fichiersComplets = [];

  for (let p = 0; p < nbPaquets; p++) {
    const debut = p * TAILLE_PAQUET;
    const fin = Math.min(debut + TAILLE_PAQUET, blocsData.length);
    const paquet = blocsData.slice(debut, fin);
    status.innerHTML = `<span class="spinner"></span> Analyse : personne ${debut + 1} à ${fin} sur ${blocsData.length}...`;

    for (const b of paquet) {
      if (b.cv && b.texteCv === undefined) b.texteCv = await extraireTextePdf(b.cv, 2);
    }
    const texte = paquet.map((b, i) => {
      const morceaux = [b.texte || (b.texteCv ? "" : "(pas de texte de mail — seulement une photo et/ou un CV)")];
      if (b.texteCv) morceaux.push(`--- Texte de son CV (mail, téléphone et infos à reprendre aussi) ---\n${b.texteCv.slice(0, 3000)}`);
      return `=== MAIL N°${i} ===\n${morceaux.filter(Boolean).join("\n")}`;
    }).join("\n\n");
    try {
      const resultats = await callExtractPdtApi({ type: "import_emails_masse", texte });
      resultats.forEach((r) => {
        const idx = Number(r.numero);
        const bloc = paquet[idx];
        if (!bloc) return;
        // Si une date de mail a été donnée et qu'aucune année de photo n'a été détectée par ailleurs, on l'utilise
        if (bloc.dateMail && !r.photo_annee) r.photo_annee = Number(bloc.dateMail);
        const source = `${bloc.texte || ""}\n${bloc.texteCv || ""}`;
        if (!r.email) r.email = trouverEmail(source);
        if (!r.telephone) r.telephone = trouverTelephone(source);
        resultatsComplets.push(r);
        fichiersComplets.push({ photos: bloc.photos, cv: bloc.cv });
      });
    } catch (err) {
      status.textContent = "Erreur : " + err.message;
      return;
    }
  }

  closeModal();
  const statusGlobal = document.getElementById("import-masse-status");
  statusGlobal.textContent = `${resultatsComplets.length} fiche(s) détectée(s) sur ${blocsData.length} personne(s). Vérifie ci-dessous avant d'importer.`;
  state.importMailsMasseResultats = resultatsComplets;
  state.importMailsMasseFichiers = fichiersComplets;
  renderImportMailsMasseReview(resultatsComplets);
}

function renderImportMailsMasseReview(resultats) {
  const container = document.getElementById("import-masse-review");
  if (!resultats.length) { container.style.display = "none"; return; }
  container.style.display = "block";
  if (!state.importMailsMasseFichiers || state.importMailsMasseFichiers.length !== resultats.length) {
    state.importMailsMasseFichiers = resultats.map(() => ({ photos: [], cv: null }));
  }

  function trouverDoublon(nom, prenom) {
    const n = (nom || "").trim().toLowerCase();
    const pr = (prenom || "").trim().toLowerCase();
    return state.personnes.find((x) => (x.nom || "").trim().toLowerCase() === n && (x.prenom || "").trim().toLowerCase() === pr);
  }

  function normaliser(txt) {
    return (txt || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  container.innerHTML = `
    <div class="filter-panel">
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:8px;">Vérifie la liste avant d'importer. Les doublons potentiels sont décochés par défaut.</div>
      <div id="mails-masse-dropzone" style="border:1px dashed var(--border); border-radius:8px; padding:14px; margin-bottom:12px; text-align:center;">
        <div style="font-size:13px; margin-bottom:8px;">Glisse ici (ou clique) <strong>toutes les photos et tous les CV</strong> dont le nom de fichier contient le nom et prénom de la personne — l'appli les associe automatiquement à la bonne ligne. <strong>Si un fichier n'a pas de nom dessus</strong>, pas de souci : choisis-le directement dans la case "Photo" ou "CV" de la ligne correspondante, dans le tableau ci-dessous.</div>
        <input type="file" id="mails-masse-fichiers-input" accept="image/*,.pdf" multiple>
        <div id="mails-masse-fichiers-status" style="font-size:12px; color:var(--text-muted); margin-top:6px;"></div>
      </div>
      <div style="max-height:400px; overflow-y:auto;">
        <table class="role-table">
          <thead><tr><th><input type="checkbox" id="mails-masse-check-all" checked></th><th>Nom</th><th>Prénom</th><th>Type</th><th>Genre</th><th>Âge</th><th>Taille</th><th>Tél</th><th>Email</th><th>Photo</th><th>CV</th><th>Statut</th></tr></thead>
          <tbody id="mails-masse-tbody">
            ${resultats.map((r, i) => {
              const doublon = trouverDoublon(r.nom, r.prenom);
              return `
              <tr>
                <td><input type="checkbox" class="mails-masse-row-check" data-idx="${i}" ${doublon ? "" : "checked"}></td>
                <td>${esc(r.nom)}</td>
                <td>${esc(r.prenom)}</td>
                <td>${esc(r.type_personne)}</td>
                <td>${esc(r.genre)}</td>
                <td>${r.age ?? ""}</td>
                <td>${r.taille_cm ?? ""}</td>
                <td>${esc(r.telephone)}</td>
                <td style="max-width:140px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(r.email)}</td>
                <td style="min-width:110px;">
                  <input type="file" class="mails-masse-photo-input" data-idx="${i}" accept="image/*" multiple style="max-width:100px; font-size:10px;">
                  <div id="mails-masse-photo-${i}" style="font-size:11px; color:var(--text-muted); margin-top:2px;">${state.importMailsMasseFichiers[i] && state.importMailsMasseFichiers[i].photos && state.importMailsMasseFichiers[i].photos.length ? "✓ " + state.importMailsMasseFichiers[i].photos.length + " photo(s)" : "—"}</div>
                  ${state.importMailsMasseFichiers[i] && state.importMailsMasseFichiers[i].photos && state.importMailsMasseFichiers[i].photos.length ? `<button type="button" class="mails-masse-photo-vider" data-idx="${i}" style="background:none; border:none; color:var(--red); cursor:pointer; font-size:10px; padding:0;">✕ retirer</button>` : ""}
                </td>
                <td style="min-width:110px;">
                  <input type="file" class="mails-masse-cv-input" data-idx="${i}" accept=".pdf" style="max-width:100px; font-size:10px;">
                  <div id="mails-masse-cv-${i}" style="font-size:11px; color:var(--text-muted); margin-top:2px;">${state.importMailsMasseFichiers[i] && state.importMailsMasseFichiers[i].cv ? "✓ " + esc(state.importMailsMasseFichiers[i].cv.name) : "—"}</div>
                  ${state.importMailsMasseFichiers[i] && state.importMailsMasseFichiers[i].cv ? `<button type="button" class="mails-masse-cv-vider" data-idx="${i}" style="background:none; border:none; color:var(--red); cursor:pointer; font-size:10px; padding:0;">✕ retirer</button>` : ""}
                </td>
                <td>${doublon ? "Doublon possible" : "Nouvelle fiche"}</td>
              </tr>
            `;
            }).join("")}
          </tbody>
        </table>
      </div>
      <div id="mails-masse-non-associes" style="font-size:12px; color:var(--orange); margin-top:8px;"></div>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:10px;">
        <button class="btn secondary" id="btn-mails-masse-annuler">Annuler</button>
        <button class="btn" id="btn-mails-masse-confirmer">Importer les fiches sélectionnées</button>
      </div>
    </div>
  `;
  document.getElementById("mails-masse-check-all").addEventListener("change", (e) => {
    document.querySelectorAll(".mails-masse-row-check").forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById("btn-mails-masse-annuler").addEventListener("click", () => { container.style.display = "none"; container.innerHTML = ""; });
  document.getElementById("btn-mails-masse-confirmer").addEventListener("click", lancerImportMailsMasse);

  const dropzone = document.getElementById("mails-masse-dropzone");
  const fichiersInput = document.getElementById("mails-masse-fichiers-input");
  enableDragDrop(dropzone, fichiersInput, { append: true });
  fichiersInput.addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    const nonAssocies = [];
    files.forEach((file) => {
      const nomFichier = normaliser(file.name);
      const idx = resultats.findIndex((r) => {
        const n = normaliser(r.nom);
        const pr = normaliser(r.prenom);
        return n && pr && nomFichier.includes(n) && nomFichier.includes(pr);
      });
      if (idx === -1) { nonAssocies.push(file.name); return; }
      if (file.type === "application/pdf") {
        state.importMailsMasseFichiers[idx].cv = file;
        document.getElementById(`mails-masse-cv-${idx}`).textContent = "✓ " + file.name;
      } else if (file.type.startsWith("image/")) {
        state.importMailsMasseFichiers[idx].photos.push(file);
        document.getElementById(`mails-masse-photo-${idx}`).textContent = "✓ " + state.importMailsMasseFichiers[idx].photos.length + " photo(s)";
      }
    });
    document.getElementById("mails-masse-fichiers-status").textContent = `${files.length - nonAssocies.length} fichier(s) associé(s) automatiquement.`;
    const zoneNonAssocies = document.getElementById("mails-masse-non-associes");
    zoneNonAssocies.textContent = nonAssocies.length ? `Non associés (nom+prénom non trouvé dans le nom de fichier) : ${nonAssocies.join(", ")}` : "";
  });

  // Sélection manuelle photo/CV directement sur la ligne d'une personne
  // (utile quand le fichier n'a pas de nom dessus : l'association se fait par la ligne, pas par le nom du fichier)
  document.querySelectorAll(".mails-masse-photo-input").forEach((input) => {
    input.addEventListener("change", (e) => {
      const idx = Number(input.dataset.idx);
      const files = Array.from(e.target.files || []);
      if (!files.length) return;
      state.importMailsMasseFichiers[idx].photos = state.importMailsMasseFichiers[idx].photos.concat(files);
      document.getElementById(`mails-masse-photo-${idx}`).textContent = "✓ " + state.importMailsMasseFichiers[idx].photos.length + " photo(s)";
    });
  });
  document.querySelectorAll(".mails-masse-cv-input").forEach((input) => {
    input.addEventListener("change", (e) => {
      const idx = Number(input.dataset.idx);
      const file = e.target.files[0];
      if (!file) return;
      state.importMailsMasseFichiers[idx].cv = file;
      document.getElementById(`mails-masse-cv-${idx}`).textContent = "✓ " + file.name;
    });
  });

  document.querySelectorAll(".mails-masse-photo-vider").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      state.importMailsMasseFichiers[idx].photos = [];
      renderImportMailsMasseReview(state.importMailsMasseResultats);
    });
  });
  document.querySelectorAll(".mails-masse-cv-vider").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.idx);
      state.importMailsMasseFichiers[idx].cv = null;
      renderImportMailsMasseReview(state.importMailsMasseResultats);
    });
  });
}

async function lancerImportMailsMasse() {
  const resultats = state.importMailsMasseResultats || [];
  const fichiers = state.importMailsMasseFichiers || [];
  const selectionnes = Array.from(document.querySelectorAll(".mails-masse-row-check:checked")).map((c) => Number(c.dataset.idx));
  if (!selectionnes.length) { alert("Sélectionne au moins une fiche."); return; }

  const status = document.getElementById("import-masse-status");
  const btn = document.getElementById("btn-mails-masse-confirmer");
  btn.disabled = true;
  let reussies = 0;
  let echecs = 0;

  for (let i = 0; i < selectionnes.length; i++) {
    const idx = selectionnes[i];
    const r = resultats[idx];
    const fich = fichiers[idx] || {};
    status.innerHTML = `<span class="spinner"></span> Import en cours : ${i + 1} sur ${selectionnes.length} (${reussies} réussie(s), ${echecs} échec(s))...`;
    try {
      let photo_url = null;
      if (fich.photos && fich.photos.length) photo_url = await uploadToStorage(fich.photos[0], "photos");
      const { data: inserted, error: errInsert } = await sb.from("personnes").insert({
        nom: r.nom || "",
        prenom: r.prenom || "",
        type_personne: ["comedien", "figurant", "comedien_figurant"].includes(r.type_personne) ? r.type_personne : "figurant",
        genre: ["Homme", "Femme", "Enfant"].includes(r.genre) ? r.genre : null,
        date_naissance: r.date_naissance || null,
        age: r.age || null,
        taille_cm: r.taille_cm || null,
        telephone: r.telephone || null,
        email: r.email || null,
        adresse: r.adresse || null,
        permis_conduire: !!r.permis_conduire,
        types_permis: r.types_permis || null,
        langues: r.langues || null,
        competences_particulieres: r.competences_particulieres || null,
        lien_instagram: r.lien_instagram || null,
        lien_showreel: r.lien_showreel || null,
        lien_site_web: r.lien_site_web || null,
        agence: r.agence || null,
        experience_parcours: r.experience_parcours || null,
        parent_nom: r.parent_nom || null,
        parent_prenom: r.parent_prenom || null,
        parent_telephone: r.parent_telephone || null,
        parent_email: r.parent_email || null,
        parent_profession: r.parent_profession || null,
        parent_notes: r.parent_notes || null,
        notes: r.notes || null,
        photo_annee: Number(r.photo_annee) || null,
        photo_url,
      }).select().single();
      if (errInsert) throw errInsert;
      if (fich.cv && inserted) {
        const cv_url = await uploadToStorage(fich.cv, "documents");
        await sb.from("documents_personne").insert({ personne_id: inserted.id, type_document: "cv", libelle: fich.cv.name, fichier_url: cv_url });
      }
      if (fich.photos && fich.photos.length > 1 && inserted) {
        for (const photoSupp of fich.photos.slice(1)) {
          const url = await uploadToStorage(photoSupp, "photos");
          await sb.from("documents_personne").insert({ personne_id: inserted.id, type_document: "photo", categorie_photo: "autre", annee_photo: r.photo_annee || null, libelle: photoSupp.name, fichier_url: url });
        }
      }
      reussies++;
    } catch (err) {
      console.error("Erreur import mail", r.nom, err);
      echecs++;
    }
  }

  status.textContent = `Import terminé : ${reussies} fiche(s) créée(s), ${echecs} échec(s).`;
  document.getElementById("import-masse-review").style.display = "none";
  document.getElementById("import-masse-review").innerHTML = "";
  state.importMailsMasseResultats = [];
  await loadPersonnes();
}

function personneFormFields(p = {}) {
  return `
  <div class="ai-extract-zone" id="ai-extract-zone">
    <p><strong>Extraction automatique</strong> — dépose les photos et le CV séparément (chacun analysé indépendamment, plus rapide et plus fiable), ou colle le texte du mail.</p>
    <div style="display:flex; gap:14px; flex-wrap:wrap; margin-top:8px;">
      <div id="ai-photo-dropzone" style="flex:1; min-width:220px; border:1px dashed var(--border); border-radius:8px; padding:8px;">
        <div style="font-size:11px; color:var(--text-muted); text-transform:uppercase; margin-bottom:4px;">Photo(s)</div>
        <input type="file" id="ai-photo-input" accept="image/*" multiple>
        <div id="ai-photo-list" style="font-size:12px; color:var(--text-muted); margin-top:4px;"></div>
        <button type="button" class="btn secondary" id="btn-analyser-photo" style="margin-top:6px;">Analyser la/les photo(s)</button>
      </div>
      <div id="ai-cv-dropzone" style="flex:1; min-width:220px; border:1px dashed var(--border); border-radius:8px; padding:8px;">
        <div style="font-size:11px; color:var(--text-muted); text-transform:uppercase; margin-bottom:4px;">CV</div>
        <input type="file" id="ai-cv-input" accept="application/pdf" multiple>
        <div id="ai-cv-list" style="font-size:12px; color:var(--text-muted); margin-top:4px;"></div>
        <button type="button" class="btn secondary" id="btn-analyser-cv" style="margin-top:6px;">Analyser le CV</button>
      </div>
    </div>
    <div id="cv-preview-container" style="display:none; margin-top:10px;">
      <div style="font-size:12px; color:var(--text-muted); margin-bottom:6px;">Aperçu du CV — clique-glisse sur la photo pour la sélectionner, puis clique "Utiliser cette zone comme photo" :</div>
      <div id="cv-preview-wrapper" style="position:relative; display:inline-block; border:1px solid var(--border); border-radius:8px; overflow:hidden; cursor:crosshair; max-width:100%;">
        <canvas id="cv-preview-canvas" style="display:block; max-width:100%;"></canvas>
        <div id="cv-crop-box" style="position:absolute; border:2px dashed var(--accent); background:rgba(232,185,74,.15); display:none; pointer-events:none;"></div>
      </div>
      <div style="margin-top:8px;">
        <button type="button" class="btn secondary" id="btn-use-crop">Utiliser cette zone comme photo</button>
        <span id="cv-crop-status" style="font-size:12px; color:var(--text-muted); margin-left:8px;"></span>
      </div>
    </div>
    <textarea id="ai-text-input" placeholder="Ou colle ici le texte du mail à analyser (pris en compte avec chaque analyse)..." style="margin-top:10px;"></textarea>
    <div id="ai-extract-status" style="font-size:12px; color:var(--text-muted); margin-top:8px;"></div>
    <div id="ai-extract-results" style="display:none; margin-top:10px; background:var(--surface); border:1px solid var(--accent); border-radius:8px; padding:10px 12px; font-size:13px;"></div>
  </div>

  <div id="doublon-alerte" style="display:none; margin:10px 0; background:rgba(232,185,74,.12); border:1px solid var(--accent); border-radius:8px; padding:10px 12px; font-size:13px;"></div>
  <fieldset>
    <legend>Identité</legend>
    <div class="field-row">
      <div class="field"><label>Prénom *</label><input type="text" id="f-prenom" value="${esc(p.prenom)}"></div>
      <div class="field"><label>Nom *</label><input type="text" id="f-nom" value="${esc(p.nom)}"></div>
      <div class="field"><label>Type</label>
        <select id="f-type">
          <option value="figurant" ${p.type_personne === "figurant" ? "selected" : ""}>Figurant</option>
          <option value="comedien" ${p.type_personne === "comedien" ? "selected" : ""}>Comédien (ne fait pas de figuration)</option>
          <option value="comedien_figurant" ${p.type_personne === "comedien_figurant" ? "selected" : ""}>Comédien + figurant</option>
        </select>
      </div>
      <div class="field"><label>Genre</label>
        <select id="f-genre">
          <option value="" ${!p.genre ? "selected" : ""}>—</option>
          <option value="Homme" ${p.genre === "Homme" ? "selected" : ""}>Homme</option>
          <option value="Femme" ${p.genre === "Femme" ? "selected" : ""}>Femme</option>
          <option value="Enfant" ${p.genre === "Enfant" ? "selected" : ""}>Enfant</option>
        </select>
      </div>
    </div>
    <div class="field-row">
      <div class="field"><label>Date de naissance</label><input type="date" id="f-date-naissance" value="${p.date_naissance || ""}"></div>
      <div class="field"><label>Âge</label><input type="number" id="f-age" value="${p.age ?? ""}"></div>
      <div class="field"><label>Photo (fichier)</label><input type="file" id="f-photo" accept="image/*"></div>
      <div class="field"><label>Année de la photo principale (ci-dessus)</label><input type="number" id="f-photo-annee" value="${p.photo_annee ?? ""}"></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Physique</legend>
    <div class="field-row">
      <div class="field"><label>Taille (cm)</label><input type="number" id="f-taille" value="${p.taille_cm ?? ""}"></div>
      <div class="field"><label>Poids (kg)</label><input type="number" id="f-poids" value="${p.poids_kg ?? ""}"></div>
      <div class="field"><label>Pointure</label><input type="number" id="f-pointure" value="${p.pointure ?? ""}"></div>
      <div class="field"><label>Tour de taille</label><input type="number" id="f-tour-taille" value="${p.tour_taille ?? ""}"></div>
      <div class="field"><label>Tour de poitrine</label><input type="number" id="f-tour-poitrine" value="${p.tour_poitrine ?? ""}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Couleur des yeux</label><input type="text" id="f-yeux" value="${esc(p.couleur_yeux)}"></div>
      <div class="field"><label>Couleur des cheveux</label><input type="text" id="f-cheveux" value="${esc(p.couleur_cheveux)}"></div>
      <div class="field"><label>Morphologie</label><input type="text" id="f-morphologie" value="${esc(p.morphologie)}"></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Contact</legend>
    <div class="field-row">
      <div class="field"><label>Téléphone</label><input type="text" id="f-tel" value="${esc(p.telephone)}"></div>
      <div class="field"><label>Email</label><input type="email" id="f-email" value="${esc(p.email)}"></div>
      <div class="field"><label>Adresse</label><input type="text" id="f-adresse" value="${esc(p.adresse)}"></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Compétences &amp; autorisations</legend>
    <div class="field-row">
      <div class="field checkbox"><input type="checkbox" id="f-permis" ${p.permis_conduire ? "checked" : ""}><label for="f-permis">Permis de conduire</label></div>
      <div class="field"><label>Type(s) de permis</label><input type="text" id="f-types-permis" value="${esc(p.types_permis)}" placeholder="B, moto..."></div>
      <div class="field"><label>Langues</label><input type="text" id="f-langues" value="${esc(p.langues)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Métier réel (si utile pour un rôle : infirmier, pompier, policier, parachutiste...)</label><input type="text" id="f-metier" value="${esc(p.metier)}" placeholder="ex infirmier, pompier, policier, parachutiste..."></div>
      <div class="field"><label>Compétences particulières</label><input type="text" id="f-competences" value="${esc(p.competences_particulieres)}" placeholder="danse, chant, sport, cascade..."></div>
    </div>
    <div class="field-row">
      <div class="field" style="flex:1;"><label>Signes particuliers</label><input type="text" id="f-signes-particuliers" value="${esc(p.signes_particuliers)}" placeholder="ex tatouages, cicatrices, petite taille, physique atypique/patibulaire..."></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Contenu professionnel</legend>
    <div class="field-row">
      <div class="field"><label>Instagram</label><input type="text" id="f-instagram" value="${esc(p.lien_instagram)}" placeholder="https://instagram.com/..."></div>
      <div class="field"><label>YouTube / bande démo</label><input type="text" id="f-showreel" value="${esc(p.lien_showreel)}" placeholder="https://youtube.com/..."></div>
      <div class="field"><label>Site personnel</label><input type="text" id="f-site" value="${esc(p.lien_site_web)}" placeholder="https://..."></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Nom de l'agence</label><input type="text" id="f-agence" value="${esc(p.agence)}"></div>
      <div class="field"><label>Lien agent / agence</label><input type="text" id="f-lien-agent" value="${esc(p.lien_agent)}" placeholder="https://..."></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Expérience &amp; parcours (théâtre, tournages, formations)</legend>
    <textarea id="f-experience" placeholder="ex : Comédie-Française (2019-2021), tournage 'Les Enfants de la Résistance' (2023), cours Cours Florent..." style="width:100%; min-height:70px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:8px; padding:8px;">${esc(p.experience_parcours)}</textarea>
  </fieldset>

  <fieldset>
    <legend>Infos administratives (pour les contrats)</legend>
    <div class="field-row">
      <div class="field"><label>Lieu de naissance</label><input type="text" id="f-lieu-naissance" value="${esc(p.lieu_naissance)}" placeholder="Ville et pays"></div>
      <div class="field"><label>Nationalité</label><input type="text" id="f-nationalite" value="${esc(p.nationalite)}"></div>
      <div class="field"><label>N° Sécurité Sociale</label><input type="text" id="f-num-secu" value="${esc(p.num_secu_sociale)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Situation familiale</label><input type="text" id="f-situation-familiale" value="${esc(p.situation_familiale)}" placeholder="CÉLIBATAIRE, MARIÉ(E)..."></div>
      <div class="field"><label>Nb enfants à charge</label><input type="text" id="f-nb-enfants" value="${esc(p.nb_enfants_charge)}"></div>
      <div class="field"><label>Nom de jeune fille</label><input type="text" id="f-nom-jeune-fille" value="${esc(p.nom_jeune_fille)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Centre de Sécurité Sociale</label><input type="text" id="f-centre-secu" value="${esc(p.centre_secu_sociale)}"></div>
      <div class="field"><label>Personne à prévenir (nom + tél)</label><input type="text" id="f-personne-prevenir" value="${esc(p.personne_a_prevenir)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>IBAN</label><input type="text" id="f-iban" value="${esc(p.iban)}" placeholder="FR76 ..."></div>
      <div class="field"><label>BIC</label><input type="text" id="f-bic" value="${esc(p.bic)}"></div>
      <div class="field"><label>Titulaire du compte (si différent)</label><input type="text" id="f-titulaire-rib" value="${esc(p.titulaire_rib)}"></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Infos du parent / tuteur (pour les mineurs)</legend>
    <div class="field-row">
      <div class="field"><label>Nom du parent</label><input type="text" id="f-parent-nom" value="${esc(p.parent_nom)}"></div>
      <div class="field"><label>Prénom du parent</label><input type="text" id="f-parent-prenom" value="${esc(p.parent_prenom)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Téléphone du parent</label><input type="text" id="f-parent-telephone" value="${esc(p.parent_telephone)}"></div>
      <div class="field"><label>Email du parent</label><input type="text" id="f-parent-email" value="${esc(p.parent_email)}"></div>
      <div class="field"><label>Profession du parent</label><input type="text" id="f-parent-profession" value="${esc(p.parent_profession)}"></div>
    </div>
    <div class="field-row">
      <div class="field" style="flex:1;"><label>Autres infos sur le parent</label><textarea id="f-parent-notes" style="width:100%; min-height:40px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:8px; padding:8px;">${esc(p.parent_notes)}</textarea></div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Notes</legend>
    <textarea id="f-notes" style="width:100%; min-height:50px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:8px; padding:8px;">${esc(p.notes)}</textarea>
  </fieldset>
  `;
}

// ==========================================================
// DOUBLONS PENDANT LA SAISIE D'UNE FICHE
// ==========================================================
function normDoublon(t) {
  return (t || "").toString().trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9@.]+/g, " ").trim();
}
function telDoublon(t) {
  const d = (t || "").toString().replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : "";
}
function chercherDoublonsFiche() {
  const v = (id) => (document.getElementById(id) || {}).value || "";
  const nom = normDoublon(v("f-nom")), prenom = normDoublon(v("f-prenom"));
  const tel = telDoublon(v("f-tel")), email = normDoublon(v("f-email")), naiss = v("f-date-naissance");
  const moi = state.currentEditingPersonneId;
  const res = [];
  for (const x of state.personnes) {
    if (moi && x.id === moi) continue;
    const raisons = [];
    const xn = normDoublon(x.nom), xp = normDoublon(x.prenom);
    if (nom && prenom && xn === nom && xp === prenom) raisons.push("même nom et prénom");
    else if (nom && naiss && xn === nom && x.date_naissance === naiss) raisons.push("même nom et date de naissance");
    if (tel && telDoublon(x.telephone) === tel) raisons.push("même téléphone");
    if (email && email.includes("@") && normDoublon(x.email) === email) raisons.push("même e-mail");
    if (raisons.length) res.push({ p: x, raisons });
  }
  return res;
}
function afficherDoublonsFiche() {
  const zone = document.getElementById("doublon-alerte");
  if (!zone) return false;
  const res = chercherDoublonsFiche();
  if (!res.length) { zone.style.display = "none"; zone.innerHTML = ""; return true; }
  const typeTxt = (t) => t === "comedien" ? "Comédien" : t === "figurant" ? "Figurant" : t ? "Comédien+Fig." : "";
  zone.innerHTML = `<div style="font-weight:600; margin-bottom:6px;">Attention : cette personne a peut-être déjà une fiche.</div>` +
    res.slice(0, 5).map(({ p, raisons }) => `
      <div style="display:flex; flex-wrap:wrap; align-items:center; gap:8px; padding:6px 0; border-top:1px solid var(--border);">
        <div style="flex:1; min-width:180px;">
          <strong>${esc(p.prenom)} ${esc(p.nom)}</strong>
          <span style="color:var(--text-muted);">${[typeTxt(p.type_personne), p.age ? p.age + " ans" : "", p.telephone || ""].filter(Boolean).map(esc).join(" · ")}</span>
          <div style="font-size:12px; color:var(--text-muted);">${esc(raisons.join(", "))}</div>
        </div>
        <button type="button" class="btn secondary" onclick="ouvrirFicheExistante('${p.id}')">Ouvrir cette fiche pour la mettre à jour</button>
      </div>`).join("") +
    `<div style="font-size:12px; color:var(--text-muted); margin-top:6px;">Si c'est bien une autre personne (homonyme), continuez simplement la saisie.</div>`;
  zone.style.display = "block";
  return true;
}
function ouvrirFicheExistante(id) {
  if (!confirm("Abandonner cette saisie et ouvrir la fiche existante pour la mettre à jour ?")) return;
  closeModal();
  openPersonneModal(id);
}
let minuterieDoublons = null;
function surveillerDoublonsFiche() {
  clearInterval(minuterieDoublons);
  let derniere = "";
  // Vérifie aussi quand les champs sont remplis automatiquement (analyse de CV / photo)
  minuterieDoublons = setInterval(() => {
    if (!document.getElementById("doublon-alerte")) { clearInterval(minuterieDoublons); return; }
    const sig = ["f-nom", "f-prenom", "f-tel", "f-email", "f-date-naissance"].map((i) => (document.getElementById(i) || {}).value || "").join("|");
    if (sig !== derniere) { derniere = sig; afficherDoublonsFiche(); }
  }, 600);
}

async function openPersonneModal(id) {
  state.currentEditingPersonneId = id;
  state.pendingDocsAfterSave = [];
  state.pendingLiensAfterSave = [];
  let p = {};
  if (id) p = state.personnes.find((x) => x.id === id) || {};

  openModal(`
    <span class="close-x" onclick="closeModalAvecConfirmation()">×</span>
    <h2>${id ? "Modifier" : "Ajouter"} une personne</h2>
    ${personneFormFields(p)}
    <fieldset id="documents-fieldset">
      <legend>Documents (CV, démo, autres)</legend>
      <div id="doc-list-container" class="doc-list"></div>
      <div class="field-row" style="margin-top:10px;">
        <div class="field">
          <label>Type</label>
          <select id="doc-type">
            <option value="photo">Photo</option>
            <option value="cv">CV</option>
            <option value="demo_video">Démo (fichier vidéo)</option>
            <option value="demo_lien">Démo (lien YouTube/Vimeo)</option>
            <option value="autre">Autre</option>
          </select>
        </div>
        <div class="field" id="doc-categorie-wrapper">
          <label>Catégorie de la photo</label>
          <select id="doc-categorie">
            <option value="portrait">Portrait</option>
            <option value="pied">En pied</option>
            <option value="vehicule">Véhicule</option>
            <option value="tenue_chic">Tenue chic</option>
            <option value="animal">Animal</option>
            <option value="autre">Autre</option>
          </select>
        </div>
        <div class="field"><label>Libellé</label><input type="text" id="doc-libelle" placeholder="ex Peugeot 208 grise, Book 2025..."></div>
        <div class="field" id="doc-annee-wrapper"><label>Année de cette photo (à ajouter ci-dessous)</label><input type="number" id="doc-annee" placeholder="ex 2023"></div>
      </div>
      <div class="field-row">
        <div class="field" id="doc-file-dropzone" style="border:1px dashed var(--border); border-radius:8px; padding:6px 8px;">
          <label>Fichier (glisser-déposer ou cliquer)</label>
          <input type="file" id="doc-file">
        </div>
        <div class="field"><label>OU lien externe</label><input type="text" id="doc-lien" placeholder="https://..."></div>
      </div>
      <button type="button" class="btn secondary" id="btn-add-doc">+ Ajouter ce document</button>
    </fieldset>
    <div style="display:flex; gap:10px; justify-content:space-between; margin-top:16px;">
      <div>${id ? `<button type="button" class="btn danger" id="btn-delete-personne">Supprimer</button>` : ""}</div>
      <div style="display:flex; gap:10px;">
        <button type="button" class="btn secondary" id="btn-cancel-close" onclick="closeModalAvecConfirmation()">Annuler</button>
        <button type="button" class="btn" id="btn-save-personne">Enregistrer</button>
      </div>
    </div>
  `);

  document.getElementById("btn-save-personne").addEventListener("click", savePersonne);
  surveillerDoublonsFiche();
  if (id) {
    document.getElementById("btn-delete-personne").addEventListener("click", () => deletePersonne(id));
    loadDocuments(id);
  }
  document.getElementById("btn-analyser-photo").addEventListener("click", () => {
    const files = Array.from(document.getElementById("ai-photo-input").files || []);
    analyserFichiers(files);
  });
  document.getElementById("btn-analyser-cv").addEventListener("click", () => {
    const files = Array.from(document.getElementById("ai-cv-input").files || []);
    analyserFichiers(files);
  });

  // Glisser-déposer sur les deux zones distinctes (photo / CV) et sur le champ photo principal
  enableDragDrop(document.getElementById("ai-photo-dropzone"), document.getElementById("ai-photo-input"), { append: true });
  document.getElementById("ai-photo-input").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    document.getElementById("ai-photo-list").textContent = files.length ? files.map((f) => f.name).join(", ") : "";
  });

  enableDragDrop(document.getElementById("ai-cv-dropzone"), document.getElementById("ai-cv-input"), { append: true });
  document.getElementById("ai-cv-input").addEventListener("change", (e) => {
    const files = Array.from(e.target.files || []);
    document.getElementById("ai-cv-list").textContent = files.length ? files.map((f) => f.name).join(", ") : "";
    const pdfFile = files.find((f) => f.type === "application/pdf");
    if (pdfFile) previewPdfFirstPage(pdfFile);
    else document.getElementById("cv-preview-container").style.display = "none";
  });

  // Filet de sécurité : si le fichier est déposé n'importe où dans la zone globale
  // (pas précisément sur une des deux petites boîtes), on le route automatiquement selon son type.
  const zoneGlobale = document.getElementById("ai-extract-zone");
  ["dragenter", "dragover"].forEach((evt) => zoneGlobale.addEventListener(evt, (e) => { e.preventDefault(); zoneGlobale.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((evt) => zoneGlobale.addEventListener(evt, (e) => { e.preventDefault(); zoneGlobale.classList.remove("dragover"); }));
  zoneGlobale.addEventListener("drop", (e) => {
    if (!e.dataTransfer.files || !e.dataTransfer.files.length) return;
    const photoInput = document.getElementById("ai-photo-input");
    const cvInput = document.getElementById("ai-cv-input");
    const dtPhoto = new DataTransfer();
    const dejaPhoto = Array.from(photoInput.files || []);
    dejaPhoto.forEach((f) => dtPhoto.items.add(f));
    const dtCv = new DataTransfer();
    const dejaCv = Array.from(cvInput.files || []);
    dejaCv.forEach((f) => dtCv.items.add(f));
    const estDoublon = (liste, f) => liste.some((existant) => existant.name === f.name && existant.size === f.size);
    Array.from(e.dataTransfer.files).forEach((f) => {
      if (f.type.startsWith("image/")) { if (!estDoublon(dejaPhoto, f)) dtPhoto.items.add(f); }
      else { if (!estDoublon(dejaCv, f)) dtCv.items.add(f); }
    });
    photoInput.files = dtPhoto.files;
    cvInput.files = dtCv.files;
    photoInput.dispatchEvent(new Event("change"));
    cvInput.dispatchEvent(new Event("change"));
  });

  const photoField = document.getElementById("f-photo").closest(".field");
  photoField.style.border = "1px dashed var(--border)";
  photoField.style.borderRadius = "8px";
  photoField.style.padding = "6px 8px";
  enableDragDrop(photoField, document.getElementById("f-photo"));

  // Afficher/masquer la catégorie et l'année selon le type de document, et activer le glisser-déposer
  const docTypeSelect = document.getElementById("doc-type");
  const docCatWrapper = document.getElementById("doc-categorie-wrapper");
  const docAnneeWrapper = document.getElementById("doc-annee-wrapper");
  function toggleDocCategorie() {
    const isPhoto = docTypeSelect.value === "photo";
    docCatWrapper.style.display = isPhoto ? "flex" : "none";
    docAnneeWrapper.style.display = isPhoto ? "flex" : "none";
  }
  docTypeSelect.addEventListener("change", toggleDocCategorie);
  toggleDocCategorie();
  enableDragDrop(document.getElementById("doc-file-dropzone"), document.getElementById("doc-file"));
}

let cvCropState = { canvas: null, scale: 1, dragging: false, startX: 0, startY: 0, rect: null };

async function previewPdfFirstPage(file) {
  try {
    if (typeof pdfjsLib !== "undefined") {
      pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    }
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1.4 });
    const canvas = document.getElementById("cv-preview-canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;

    document.getElementById("cv-preview-container").style.display = "block";
    document.getElementById("cv-crop-status").textContent = "";
    document.getElementById("cv-crop-box").style.display = "none";
    cvCropState = { canvas, scale: 1, dragging: false, startX: 0, startY: 0, rect: null };
    bindCvCropEvents(canvas);
  } catch (e) {
    console.error("Erreur prévisualisation PDF", e);
    document.getElementById("cv-preview-container").style.display = "none";
  }
}

function bindCvCropEvents(canvas) {
  const wrapper = document.getElementById("cv-preview-wrapper");
  const cropBox = document.getElementById("cv-crop-box");

  function getPos(e) {
    const r = canvas.getBoundingClientRect();
    const scaleX = canvas.width / r.width;
    const scaleY = canvas.height / r.height;
    return { x: (e.clientX - r.left) * scaleX, y: (e.clientY - r.top) * scaleY, dispX: e.clientX - r.left, dispY: e.clientY - r.top };
  }

  canvas.onmousedown = (e) => {
    const pos = getPos(e);
    cvCropState.dragging = true;
    cvCropState.startX = pos.x;
    cvCropState.startY = pos.y;
    cropBox.style.left = pos.dispX + "px";
    cropBox.style.top = pos.dispY + "px";
    cropBox.style.width = "0px";
    cropBox.style.height = "0px";
    cropBox.style.display = "block";
  };
  wrapper.onmousemove = (e) => {
    if (!cvCropState.dragging) return;
    const pos = getPos(e);
    const r = canvas.getBoundingClientRect();
    const startDispX = cvCropState.startX / (canvas.width / r.width);
    const startDispY = cvCropState.startY / (canvas.height / r.height);
    const left = Math.min(startDispX, pos.dispX);
    const top = Math.min(startDispY, pos.dispY);
    const w = Math.abs(pos.dispX - startDispX);
    const h = Math.abs(pos.dispY - startDispY);
    cropBox.style.left = left + "px";
    cropBox.style.top = top + "px";
    cropBox.style.width = w + "px";
    cropBox.style.height = h + "px";
    cvCropState.rect = {
      x: Math.min(cvCropState.startX, pos.x),
      y: Math.min(cvCropState.startY, pos.y),
      w: Math.abs(pos.x - cvCropState.startX),
      h: Math.abs(pos.y - cvCropState.startY),
    };
  };
  window.addEventListener("mouseup", () => { cvCropState.dragging = false; });
}

document.addEventListener("click", async (e) => {
  if (e.target && e.target.id === "btn-use-crop") {
    const status = document.getElementById("cv-crop-status");
    const rect = cvCropState.rect;
    if (!rect || rect.w < 10 || rect.h < 10) { status.textContent = "Dessine d'abord un rectangle sur la photo (clique-glisse)."; return; }
    const srcCanvas = cvCropState.canvas;
    const cropCanvas = document.createElement("canvas");
    cropCanvas.width = rect.w;
    cropCanvas.height = rect.h;
    cropCanvas.getContext("2d").drawImage(srcCanvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
    cropCanvas.toBlob((blob) => {
      const photoFile = new File([blob], "photo-cv-decoupee.png", { type: "image/png" });
      try {
        const dt = new DataTransfer();
        dt.items.add(photoFile);
        document.getElementById("f-photo").files = dt.files;
        status.textContent = "Photo découpée reprise comme photo principale.";
      } catch (e2) {
        status.textContent = "Erreur : navigateur non compatible.";
      }
    }, "image/png");
  }
});

function enableDragDrop(zoneEl, fileInputEl, options = {}) {
  if (!zoneEl || !fileInputEl) return;
  const append = !!options.append;
  ["dragenter", "dragover"].forEach((evt) =>
    zoneEl.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); zoneEl.classList.add("dragover"); })
  );
  ["dragleave", "drop"].forEach((evt) =>
    zoneEl.addEventListener(evt, (e) => { e.preventDefault(); e.stopPropagation(); zoneEl.classList.remove("dragover"); })
  );
  zoneEl.addEventListener("drop", (e) => {
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      if (append && fileInputEl.multiple) {
        const dt = new DataTransfer();
        const dejaPresents = Array.from(fileInputEl.files || []);
        dejaPresents.forEach((f) => dt.items.add(f));
        Array.from(e.dataTransfer.files).forEach((f) => {
          const doublon = dejaPresents.some((existant) => existant.name === f.name && existant.size === f.size);
          if (!doublon) dt.items.add(f);
        });
        fileInputEl.files = dt.files;
      } else {
        fileInputEl.files = e.dataTransfer.files;
      }
      fileInputEl.dispatchEvent(new Event("change"));
    }
  });
}

// Repère une année (19xx/20xx) dans un ou plusieurs noms de fichiers, sans passer par l'IA
// (filet de sécurité si l'IA ne la remplit pas correctement elle-même).
function detecterAnneeDansNoms(nomsFichiers) {
  if (!nomsFichiers || !nomsFichiers.length) return null;
  for (const nom of nomsFichiers) {
    const matches = nom.match(/(19|20)\d{2}/g);
    if (matches && matches.length) return Number(matches[matches.length - 1]);
  }
  return null;
}

// Repère un motif "Né 64" / "NE64" / "Née_01" dans le nom de fichier (année de naissance en 2 chiffres,
// juste après le nom/prénom) et calcule l'âge actuel correspondant, sans passer par l'IA.
// Repère un motif "26_ANS" / "26 ans" (âge de la personne AU MOMENT de la photo) dans le nom du fichier.
// Combiné à l'année de la photo si elle est aussi détectée, permet d'estimer l'âge actuel réel
// (important : une photo ancienne indique un âge qui a pu beaucoup changer depuis).
function detecterAgeALaPhotoDansNoms(nomsFichiers) {
  if (!nomsFichiers || !nomsFichiers.length) return null;
  for (const nom of nomsFichiers) {
    const m = nom.match(/(\d{1,2})[_\s]?ans?\b/i);
    if (m) {
      const ageALaPhoto = Number(m[1]);
      const anneePhoto = detecterAnneeDansNoms([nom]);
      return { ageALaPhoto, anneePhoto };
    }
  }
  return null;
}

function detecterNaissanceDansNoms(nomsFichiers) {
  if (!nomsFichiers || !nomsFichiers.length) return null;
  for (const nom of nomsFichiers) {
    const m = nom.match(/n[ée]e?[_\s]?(\d{2})(?!\d)/i);
    if (m) {
      const deuxChiffres = Number(m[1]);
      const anneeActuelle = new Date().getFullYear();
      const seuil = anneeActuelle % 100;
      const anneeNaissance = deuxChiffres <= seuil ? 2000 + deuxChiffres : 1900 + deuxChiffres;
      return { age: anneeActuelle - anneeNaissance, anneeNaissance };
    }
  }
  return null;
}

async function analyserFichiers(files) {
  const textInput = document.getElementById("ai-text-input");
  const status = document.getElementById("ai-extract-status");
  const texte = textInput.value.trim();

  if (!files.length && !texte) { status.textContent = "Ajoute au moins un fichier ou du texte."; return; }

  status.innerHTML = `<span class="spinner"></span> Analyse en cours...`;
  document.getElementById("ai-extract-results").style.display = "none";
  // Retirer les éventuels doublons (même fichier déjà mis de côté lors d'une analyse précédente)
  state.pendingDocsAfterSave = state.pendingDocsAfterSave.filter((doc) => !files.some((f) => f.name === doc.file.name && f.size === doc.file.size));
  try {
    const images = []; // {data, mediaType}
    const pdfs = []; // {data}
    const nomsFichiers = [];
    let mainPhotoFile = null;

    const unreadableFiles = [];
    const textesCv = [];
    for (const file of files) {
      nomsFichiers.push(file.name);
      if (file.type.startsWith("image/")) {
        images.push({ data: await redimensionnerImagePourAnalyse(file), mediaType: "image/jpeg" });
        if (!mainPhotoFile) mainPhotoFile = file; // la 1ère image sert de photo principale
        else state.pendingDocsAfterSave.push({ file, type_document: "photo", categorie_photo: "autre" });
      } else if (file.type === "application/pdf") {
        const pagesImages = await convertirPdfEnImagesCompressees(file);
        pagesImages.forEach((data) => images.push({ data, mediaType: "image/jpeg" }));
        const texteCv = await extraireTextePdf(file);
        if (texteCv) textesCv.push(`--- Texte du CV « ${file.name} » ---\n${texteCv}`);
        state.pendingDocsAfterSave.push({ file, type_document: "cv", categorie_photo: null });
      } else if (file.type.startsWith("video/")) {
        state.pendingDocsAfterSave.push({ file, type_document: "demo_video", categorie_photo: null });
      } else {
        // Formats non lisibles par l'IA (ex: .rtfd, .doc, .pages...) : seul le nom du fichier sera utilisé
        unreadableFiles.push(file.name);
        state.pendingDocsAfterSave.push({ file, type_document: "autre", categorie_photo: null });
      }
    }

    const texteComplet = [texte, ...textesCv].filter(Boolean).join("\n\n");
    const payload = { texte: texteComplet || undefined, images, pdfs, nomsFichiers };
    const res = await fetch("/api/extract-info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let json;
    try {
      json = await res.json();
    } catch (e) {
      status.textContent = `Le serveur a mis trop de temps à répondre (trop de fichiers analysés d'un coup, code ${res.status}). Réessaie avec moins de fichiers à la fois (ex: juste la photo, puis juste le CV séparément).`;
      return;
    }
    if (json.error) { status.textContent = "Erreur : " + json.error; return; }
    const d = json.extracted || {};
    if (!d.email) d.email = trouverEmail(texteComplet);
    if (!d.telephone) d.telephone = trouverTelephone(texteComplet);
    const setVal = (id, val) => { const el = document.getElementById(id); if (el && val !== null && val !== undefined && val !== "") el.value = val; };
    setVal("f-prenom", d.prenom); setVal("f-nom", d.nom);
    const naissanceDetectee = detecterNaissanceDansNoms(nomsFichiers);
    const ageAPhotoDetecte = detecterAgeALaPhotoDansNoms(nomsFichiers);
    let ageEstimeDepuisNomFichier = naissanceDetectee ? naissanceDetectee.age : null;
    if (ageAPhotoDetecte) {
      const anneeActuelle = new Date().getFullYear();
      ageEstimeDepuisNomFichier = ageAPhotoDetecte.anneePhoto
        ? ageAPhotoDetecte.ageALaPhoto + (anneeActuelle - ageAPhotoDetecte.anneePhoto)
        : ageAPhotoDetecte.ageALaPhoto;
    }
    setVal("f-date-naissance", d.date_naissance); setVal("f-age", d.age || ageEstimeDepuisNomFichier);
    if (naissanceDetectee) {
      const notesField = document.getElementById("f-notes");
      const mention = `Né(e) en ${naissanceDetectee.anneeNaissance}`;
      if (notesField && !notesField.value.includes(mention)) {
        notesField.value = notesField.value ? `${notesField.value}\n${mention}` : mention;
      }
    }
    if (ageAPhotoDetecte) {
      const notesField = document.getElementById("f-notes");
      const mention = ageAPhotoDetecte.anneePhoto
        ? `Photo prise à ${ageAPhotoDetecte.ageALaPhoto} ans (en ${ageAPhotoDetecte.anneePhoto}) — âge actuel estimé : ${ageEstimeDepuisNomFichier} ans`
        : `Photo prise à ${ageAPhotoDetecte.ageALaPhoto} ans (année de la photo inconnue — vérifier si la photo est récente)`;
      if (notesField && !notesField.value.includes("Photo prise à")) {
        notesField.value = notesField.value ? `${notesField.value}\n${mention}` : mention;
      }
    }
    setVal("f-taille", d.taille_cm); setVal("f-poids", d.poids_kg); setVal("f-pointure", d.pointure);
    setVal("f-tour-taille", d.tour_taille); setVal("f-tour-poitrine", d.tour_poitrine);
    setVal("f-yeux", d.couleur_yeux); setVal("f-cheveux", d.couleur_cheveux); setVal("f-morphologie", d.morphologie);
    setVal("f-genre", d.genre);
    setVal("f-photo-annee", d.photo_annee || detecterAnneeDansNoms(nomsFichiers));
    setVal("f-tel", d.telephone); setVal("f-email", d.email); setVal("f-adresse", d.adresse);
    if (d.permis_conduire) document.getElementById("f-permis").checked = true;
    setVal("f-types-permis", d.types_permis); setVal("f-langues", d.langues);
    setVal("f-competences", d.competences_particulieres);
    setVal("f-signes-particuliers", d.signes_particuliers);
    setVal("f-metier", d.metier);
    setVal("f-showreel", d.lien_showreel); setVal("f-site", d.lien_site_web); setVal("f-agence", d.agence);
    setVal("f-instagram", d.lien_instagram); setVal("f-lien-agent", d.lien_agent);
    setVal("f-iban", d.iban); setVal("f-bic", d.bic); setVal("f-titulaire-rib", d.titulaire_rib);
    setVal("f-parent-nom", d.parent_nom); setVal("f-parent-prenom", d.parent_prenom); setVal("f-parent-telephone", d.parent_telephone);
    setVal("f-parent-email", d.parent_email); setVal("f-parent-profession", d.parent_profession); setVal("f-parent-notes", d.parent_notes);
    setVal("f-experience", d.experience_parcours);
    setVal("f-notes", d.notes);
    // Reprendre automatiquement la 1ère photo comme photo principale
    if (mainPhotoFile) {
      try {
        const dt = new DataTransfer();
        dt.items.add(mainPhotoFile);
        document.getElementById("f-photo").files = dt.files;
      } catch (e2) { /* navigateur trop ancien, tant pis */ }
    }

    const nbExtra = state.pendingDocsAfterSave.length;

    // Encadré récapitulatif de ce que l'IA a trouvé
    const resultsBox = document.getElementById("ai-extract-results");
    const champsTrouves = [];
    if (d.nom || d.prenom) champsTrouves.push(`<strong>Identité :</strong> ${esc(d.prenom || "")} ${esc(d.nom || "")}`);
    if (d.taille_cm) champsTrouves.push(`<strong>Taille :</strong> ${d.taille_cm} cm`);
    if (d.telephone || d.email) champsTrouves.push(`<strong>Contact :</strong> ${esc(d.telephone || "")} ${esc(d.email || "")}`);
    if (d.permis_conduire) champsTrouves.push(`<strong>Permis :</strong> ${esc(d.types_permis || "oui")}`);
    if (d.metier) champsTrouves.push(`<strong>Métier :</strong> ${esc(d.metier)}`);
    if (d.lien_instagram) champsTrouves.push(`<strong>Instagram :</strong> ${esc(d.lien_instagram)}`);
    if (d.lien_showreel) champsTrouves.push(`<strong>YouTube / démo :</strong> ${esc(d.lien_showreel)}`);
    if (d.lien_site_web) champsTrouves.push(`<strong>Site personnel :</strong> ${esc(d.lien_site_web)}`);
    if (d.lien_agent || d.agence) champsTrouves.push(`<strong>Agence/agent :</strong> ${esc(d.agence || "")} ${esc(d.lien_agent || "")}`);
    if (d.iban) champsTrouves.push(`<strong>RIB détecté :</strong> IBAN ${esc(d.iban)}${d.bic ? " — BIC " + esc(d.bic) : ""}${d.titulaire_rib ? " — Titulaire : " + esc(d.titulaire_rib) : ""}`);
    if (d.photo_annee) champsTrouves.push(`<strong>Année de la photo :</strong> ${esc(d.photo_annee)}`);
    if (naissanceDetectee) champsTrouves.push(`<strong>Naissance détectée dans le nom du fichier :</strong> Né(e) en ${naissanceDetectee.anneeNaissance} (âge ${naissanceDetectee.age} ans)`);
    if (ageAPhotoDetecte) champsTrouves.push(`<strong>Âge à la photo détecté :</strong> ${ageAPhotoDetecte.ageALaPhoto} ans${ageAPhotoDetecte.anneePhoto ? " en " + ageAPhotoDetecte.anneePhoto + " — âge actuel estimé : " + ageEstimeDepuisNomFichier + " ans" : ""}`);
    if (d.competences_particulieres) champsTrouves.push(`<strong>Compétences :</strong> ${esc(d.competences_particulieres)}`);
    if (d.experience_parcours) champsTrouves.push(`<strong>Expérience / parcours :</strong><br>${esc(d.experience_parcours).replace(/\n/g, "<br>")}`);
    if (d.notes) champsTrouves.push(`<strong>Autres notes :</strong> ${esc(d.notes)}`);
    if (state.pendingDocsAfterSave.length) {
      champsTrouves.push(`<strong>Fichiers mis de côté :</strong> ${state.pendingDocsAfterSave.map((x) => esc(x.file.name) + " (" + x.type_document + ")").join(", ")} — seront ajoutés aux documents après enregistrement.`);
    }
    if (unreadableFiles.length) {
      champsTrouves.push(`<span style="color:var(--red);">Attention : Format non lisible par l'IA :</span> ${unreadableFiles.map(esc).join(", ")} — seul le nom du fichier a pu être analysé. Convertis-le en PDF (Fichier → Exporter/Imprimer en PDF) pour que le contenu (théâtre, tournages, formations) soit vraiment lu.`);
    }
    if (champsTrouves.length) {
      resultsBox.style.display = "block";
      resultsBox.innerHTML = `<div style="color:var(--accent); font-weight:700; margin-bottom:6px;">Ce que l'IA a relevé :</div>` + champsTrouves.map((c) => `<div style="margin-bottom:6px;">${c}</div>`).join("");
    } else {
      resultsBox.style.display = "block";
      resultsBox.innerHTML = `<div style="color:var(--text-muted);">Aucune information exploitable trouvée. Vérifie le fichier ou complète manuellement.</div>`;
    }

    // Détection de doublon : si cette personne existe peut-être déjà, proposer de mettre à jour sa fiche plutôt que d'en créer une nouvelle
    if (!state.currentEditingPersonneId) {
      const emailNorm = (d.email || "").trim().toLowerCase();
      const nomNorm = (d.nom || "").trim().toLowerCase();
      const prenomNorm = (d.prenom || "").trim().toLowerCase();
      const doublon = state.personnes.find((p) => {
        const memeEmail = emailNorm && (p.email || "").trim().toLowerCase() === emailNorm;
        const memeNom = nomNorm && prenomNorm && (p.nom || "").trim().toLowerCase() === nomNorm && (p.prenom || "").trim().toLowerCase() === prenomNorm;
        return memeEmail || memeNom;
      });
      if (doublon) {
        const banner = document.createElement("div");
        banner.style.cssText = "margin-top:10px; background:rgba(232,185,74,.12); border:1px solid var(--accent); border-radius:8px; padding:10px 12px;";
        banner.innerHTML = `
          <div style="margin-bottom:8px;">Une fiche existe peut-être déjà pour <strong>${esc(doublon.prenom)} ${esc(doublon.nom)}</strong>${doublon.photo_annee ? " (photo actuelle de " + doublon.photo_annee + ")" : ""}. Tu peux mettre à jour sa fiche existante avec cette nouvelle photo (l'ancienne sera conservée, datée, dans sa galerie) au lieu de créer un doublon.</div>
          <button type="button" class="btn secondary" id="btn-maj-doublon">Mettre à jour la fiche existante</button>
        `;
        resultsBox.appendChild(banner);
        document.getElementById("btn-maj-doublon").addEventListener("click", async () => {
          const btn = document.getElementById("btn-maj-doublon");
          btn.disabled = true;
          btn.textContent = "Mise à jour en cours...";
          try {
            if (mainPhotoFile) {
              const url = await uploadToStorage(mainPhotoFile, "photos");
              await setPhotoTrombi(doublon.id, url);
            } else {
              closeModal();
              await openFicheModal(doublon.id);
            }
          } catch (err) {
            alert("Erreur : " + err.message);
            btn.disabled = false;
            btn.textContent = "Mettre à jour la fiche existante";
          }
        });
      }
    }

    status.textContent = `Champs pré-remplis${mainPhotoFile ? " (photo reprise automatiquement)" : ""}${nbExtra ? ` — ${nbExtra} fichier(s) en attente` : ""}. Vérifie ci-dessous et dans le formulaire avant d'enregistrer.`;
  } catch (e) {
    status.textContent = "Erreur : " + e.message;
  }
}

async function savePersonne() {
  const val = (id) => document.getElementById(id).value;
  const num = (id) => { const v = val(id); return v === "" ? null : Number(v); };

  const record = {
    prenom: val("f-prenom"), nom: val("f-nom"), type_personne: val("f-type"), genre: val("f-genre") || null,
    date_naissance: val("f-date-naissance") || null, age: num("f-age"),
    taille_cm: num("f-taille"), poids_kg: num("f-poids"), pointure: num("f-pointure"),
    tour_taille: num("f-tour-taille"), tour_poitrine: num("f-tour-poitrine"),
    couleur_yeux: val("f-yeux"), couleur_cheveux: val("f-cheveux"), morphologie: val("f-morphologie"),
    telephone: val("f-tel"), email: val("f-email"), adresse: val("f-adresse"),
    permis_conduire: document.getElementById("f-permis").checked, types_permis: val("f-types-permis"),
    langues: val("f-langues"), competences_particulieres: val("f-competences"), metier: val("f-metier"),
    signes_particuliers: val("f-signes-particuliers"),
    lien_showreel: val("f-showreel"), lien_site_web: val("f-site"), agence: val("f-agence"),
    lien_instagram: val("f-instagram"), lien_agent: val("f-lien-agent"),
    experience_parcours: val("f-experience"),
    lieu_naissance: val("f-lieu-naissance"), nationalite: val("f-nationalite"), num_secu_sociale: val("f-num-secu"),
    situation_familiale: val("f-situation-familiale"), nb_enfants_charge: val("f-nb-enfants"), nom_jeune_fille: val("f-nom-jeune-fille"),
    centre_secu_sociale: val("f-centre-secu"), personne_a_prevenir: val("f-personne-prevenir"),
    iban: val("f-iban"), bic: val("f-bic"), titulaire_rib: val("f-titulaire-rib"),
    parent_nom: val("f-parent-nom"), parent_prenom: val("f-parent-prenom"), parent_telephone: val("f-parent-telephone"),
    parent_email: val("f-parent-email"), parent_profession: val("f-parent-profession"), parent_notes: val("f-parent-notes"),
    photo_annee: num("f-photo-annee"), notes: val("f-notes"),
    updated_at: new Date().toISOString(),
  };

  if (!record.prenom || !record.nom) { alert("Le nom et le prénom sont obligatoires."); return; }

  const photoFile = document.getElementById("f-photo").files[0];

  const wasNew = !state.currentEditingPersonneId;
  let personneId = state.currentEditingPersonneId;
  const saveBtn = document.getElementById("btn-save-personne");
  const originalLabel = saveBtn.textContent;
  try {
    saveBtn.disabled = true;
    saveBtn.textContent = "Enregistrement...";

    if (photoFile) record.photo_url = await uploadToStorage(photoFile, "photos");

    if (personneId) {
      const { error } = await sb.from("personnes").update(record).eq("id", personneId);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from("personnes").insert(record).select().single();
      if (error) throw error;
      personneId = data.id;
    }

    // Ajout des fichiers en attente (CV, démo, photos supplémentaires détectés lors de l'extraction IA ou ajoutés manuellement avant le 1er enregistrement)
    if (state.pendingDocsAfterSave.length) {
      saveBtn.textContent = `Ajout de ${state.pendingDocsAfterSave.length} document(s)...`;
      for (const doc of state.pendingDocsAfterSave) {
        try {
          const fichier_url = await uploadToStorage(doc.file, doc.type_document === "photo" ? "photos" : "documents");
          await sb.from("documents_personne").insert({
            personne_id: personneId,
            type_document: doc.type_document,
            categorie_photo: doc.categorie_photo || null,
            annee_photo: doc.annee_photo || null,
            libelle: doc.libelle || doc.file.name,
            fichier_url,
            lien_externe: doc.lien_externe || null,
          });
        } catch (docErr) {
          console.error("Erreur ajout document", doc.file.name, docErr);
        }
      }
      state.pendingDocsAfterSave = [];
    }

    // Liens (démo YouTube, etc.) ajoutés avant le 1er enregistrement, sans fichier associé
    if (state.pendingLiensAfterSave && state.pendingLiensAfterSave.length) {
      for (const doc of state.pendingLiensAfterSave) {
        try {
          await sb.from("documents_personne").insert({
            personne_id: personneId,
            type_document: doc.type_document,
            categorie_photo: doc.categorie_photo || null,
            annee_photo: doc.annee_photo || null,
            libelle: doc.libelle || null,
            lien_externe: doc.lien_externe || null,
          });
        } catch (docErr) {
          console.error("Erreur ajout lien", docErr);
        }
      }
      state.pendingLiensAfterSave = [];
    }

    await loadPersonnes();

    if (wasNew) {
      // On garde la fenêtre ouverte pour permettre d'ajouter tout de suite des photos/documents supplémentaires
      state.currentEditingPersonneId = personneId;
      document.getElementById("documents-fieldset").style.display = "";
      await loadDocuments(personneId);
      document.getElementById("btn-cancel-close").textContent = "Fermer";
      state.modalModifie = false;
      saveBtn.disabled = false;
      saveBtn.textContent = "Enregistrer les modifications";
      const statusEl = document.getElementById("ai-extract-status");
      if (statusEl) statusEl.textContent = "";
      const resultsBox = document.getElementById("ai-extract-results");
      if (resultsBox) resultsBox.innerHTML = `<div style="color:var(--green);">Fiche créée. Tu peux maintenant ajouter d'autres photos (portrait, pied, véhicule...) ou documents dans la section "Documents" ci-dessous, puis cliquer "Fermer".</div>`;
      if (resultsBox) resultsBox.style.display = "block";
    } else {
      closeModal();
    }
  } catch (e) {
    alert("Erreur lors de l'enregistrement : " + e.message);
    saveBtn.disabled = false;
    saveBtn.textContent = originalLabel;
  }
}

async function deletePersonne(id) {
  if (!confirm("Supprimer définitivement cette personne (et ses documents) ?")) return;
  const { error } = await sb.from("personnes").delete().eq("id", id);
  if (error) { alert("Erreur : " + error.message); return; }
  closeModal();
  await loadPersonnes();
}

async function loadDocuments(personneId) {
  const { data } = await sb.from("documents_personne").select("*").eq("personne_id", personneId).order("created_at", { ascending: false });
  renderDocuments(data || []);
}
function renderDocuments(docs) {
  const container = document.getElementById("doc-list-container");
  const labels = { cv: "CV", demo_video: "Démo vidéo", demo_lien: "Démo (lien)", photo: "Photo", autre: "Autre" };
  const catLabels = { portrait: "Portrait", pied: "En pied", vehicule: "Véhicule", tenue_chic: "Tenue chic", animal: "Animal", autre: "Autre" };
  if (!docs.length) { container.innerHTML = `<div style="color:var(--text-muted); font-size:13px;">Aucun document ajouté.</div>`; return; }
  container.innerHTML = docs.map((d) => `
    <div class="doc-item">
      <span class="type-tag">${labels[d.type_document] || d.type_document}${d.type_document === "photo" && d.categorie_photo ? " · " + catLabels[d.categorie_photo] : ""}</span>
      <a href="${esc(d.fichier_url || d.lien_externe)}" target="_blank">${esc(d.libelle || d.fichier_url || d.lien_externe)}</a>
      ${d.fichier_url ? `<button type="button" class="btn-icon btn-telecharger-doc" data-url="${esc(d.fichier_url)}" data-nom="${esc(nomFichierDoc(d, (state.personnes || []).find((x) => x.id === state.currentEditingPersonneId)))}">Télécharger</button>` : ""}
      ${d.type_document === "photo" ? `<input type="number" class="doc-annee-edit" data-doc-id="${d.id}" value="${d.annee_photo ?? ""}" placeholder="Année" style="width:64px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:6px; padding:3px 5px; font-size:12px;">` : ""}
      <button class="btn-icon" onclick="deleteDocument('${d.id}', '${state.currentEditingPersonneId}')">Supprimer</button>
    </div>
  `).join("");
  document.querySelectorAll(".doc-annee-edit").forEach((input) => {
    input.addEventListener("blur", async () => {
      const val = input.value === "" ? null : Number(input.value);
      await sb.from("documents_personne").update({ annee_photo: val }).eq("id", input.dataset.docId);
    });
  });
}
async function deleteDocument(docId, personneId) {
  await sb.from("documents_personne").delete().eq("id", docId);
  loadDocuments(personneId);
}
document.addEventListener("click", async (e) => {
  if (e.target && e.target.id === "btn-add-doc") {
    const personneId = state.currentEditingPersonneId;
    const type_document = document.getElementById("doc-type").value;
    const libelle = document.getElementById("doc-libelle").value;
    const file = document.getElementById("doc-file").files[0];
    const lien = document.getElementById("doc-lien").value.trim();
    const categorie_photo = type_document === "photo" ? document.getElementById("doc-categorie").value : null;
    const annee_photo = type_document === "photo" ? (document.getElementById("doc-annee").value || null) : null;

    if (!file && !lien) { alert("Choisis un fichier ou renseigne un lien."); return; }

    if (!personneId) {
      // La fiche n'est pas encore enregistrée : on met ce document de côté,
      // il sera ajouté automatiquement en même temps que la fiche au prochain clic sur "Enregistrer".
      if (file) {
        state.pendingDocsAfterSave.push({ file, type_document, categorie_photo, annee_photo, libelle, lien_externe: lien || null });
      } else {
        state.pendingLiensAfterSave = state.pendingLiensAfterSave || [];
        state.pendingLiensAfterSave.push({ type_document, categorie_photo, annee_photo, libelle, lien_externe: lien });
      }
      document.getElementById("doc-libelle").value = "";
      document.getElementById("doc-annee").value = "";
      document.getElementById("doc-lien").value = "";
      document.getElementById("doc-file").value = "";
      const statusEl = document.getElementById("ai-extract-status");
      if (statusEl) statusEl.textContent = "Document mis en attente — il sera ajouté automatiquement à l'enregistrement de la fiche.";
      return;
    }

    try {
      let fichier_url = null;
      if (file) fichier_url = await uploadToStorage(file, type_document === "photo" ? "photos" : "documents");
      await sb.from("documents_personne").insert({ personne_id: personneId, type_document, categorie_photo, annee_photo, libelle, fichier_url, lien_externe: lien || null });
      document.getElementById("doc-libelle").value = "";
      document.getElementById("doc-annee").value = "";
      document.getElementById("doc-lien").value = "";
      document.getElementById("doc-file").value = "";
      loadDocuments(personneId);
    } catch (err) {
      alert("Erreur : " + err.message);
    }
  }
});

// ==========================================================
// ONGLET TROMBINOSCOPE
// ==========================================================
document.getElementById("tf-planche").addEventListener("change", () => {
  const isPortraits = document.getElementById("tf-planche").value === "portraits";
  document.getElementById("tf-type-wrapper").style.display = isPortraits ? "flex" : "none";
});

async function generateTrombinoscope() {
  const planche = document.getElementById("tf-planche").value;
  if (planche === "portraits") return generateTrombinoscopePortraits();
  return generateTrombinoscopeCategorie(planche);
}

async function generateTrombinoscopePortraits() {
  let query = sb.from("personnes").select("*");
  const type = document.getElementById("tf-type").value;
  const genre = document.getElementById("tf-genre").value;
  const nom = document.getElementById("tf-nom").value.trim().toLowerCase();
  const tailleMin = document.getElementById("tf-taille-min").value;
  const tailleMax = document.getElementById("tf-taille-max").value;
  const ageMin = document.getElementById("tf-age-min").value;
  const ageMax = document.getElementById("tf-age-max").value;
  const permis = document.getElementById("tf-permis").checked;
  const metier = document.getElementById("tf-metier").value.trim().toLowerCase();
  const competence = document.getElementById("tf-competence").value.trim().toLowerCase();
  const langue = document.getElementById("tf-langue").value.trim().toLowerCase();
  const rechercheLibre = document.getElementById("tf-recherche-libre").value.trim().toLowerCase();
  const trancheAge = document.getElementById("tf-tranche-age").value;

  if (type) query = query.eq("type_personne", type);
  if (genre) query = query.eq("genre", genre);
  if (tailleMin) query = query.gte("taille_cm", Number(tailleMin));
  if (tailleMax) query = query.lte("taille_cm", Number(tailleMax));
  if (ageMin) query = query.gte("age", Number(ageMin));
  if (ageMax) query = query.lte("age", Number(ageMax));
  if (trancheAge === "adultes") query = query.gte("age", 18);
  else if (trancheAge === "enfants") query = query.gte("age", 0).lte("age", 15);
  else if (trancheAge === "ados") query = query.gte("age", 16).lte("age", 17);
  const anneePhotoMax = document.getElementById("tf-annee-photo-max").value;
  if (anneePhotoMax) query = query.lte("photo_annee", Number(anneePhotoMax)).not("photo_annee", "is", null);
  if (permis) query = query.eq("permis_conduire", true);

  const { data, error } = await query.order("nom");
  if (error) { alert(error.message); return; }
  let list = data || [];
  if (nom) list = list.filter((p) => `${p.prenom} ${p.nom}`.toLowerCase().includes(nom));
  if (metier) list = list.filter((p) => (p.metier || "").toLowerCase().includes(metier));
  if (competence) list = list.filter((p) => (p.competences_particulieres || "").toLowerCase().includes(competence));
  if (langue) list = list.filter((p) => (p.langues || "").toLowerCase().includes(langue));
  if (rechercheLibre) {
    const motsCles = (rechercheLibre === state.derniereRechercheIntelligenteMot && state.motsRechercheIntelligente.length)
      ? state.motsRechercheIntelligente
      : [rechercheLibre];
    list = list.filter((p) => {
      const champs = [
        p.nom, p.prenom, p.metier, p.competences_particulieres, p.langues,
        p.morphologie, p.couleur_yeux, p.couleur_cheveux, p.notes,
        p.experience_parcours, p.agence, p.adresse, p.types_permis, p.signes_particuliers,
      ];
      return champs.some((c) => {
        const valeur = (c || "").toLowerCase();
        return motsCles.some((mot) => valeur.includes(mot));
      });
    });
  }

  // Lieu d'habitation et année d'entrée sur le site (date de création de la fiche)
  const lieu = normDoublon(document.getElementById("tf-lieu").value);
  if (lieu) list = list.filter((p) => normDoublon(p.adresse).includes(lieu));
  const anneeEntree = document.getElementById("tf-annee-entree").value;
  if (anneeEntree) list = list.filter((p) => p.created_at && new Date(p.created_at).getFullYear() === Number(anneeEntree));
  list = trierTrombi(list, document.getElementById("tf-tri").value);

  document.getElementById("trombi-count").textContent = `${list.length} personne(s) correspondent aux critères.`;
  const grid = document.getElementById("trombi-results");
  const panelRenouvellement = document.getElementById("trombi-renouvellement-panel");
  if (anneePhotoMax && list.length) {
    const avecEmail = list.filter((p) => p.email);
    panelRenouvellement.style.display = "block";
    panelRenouvellement.innerHTML = `
      <div class="filter-panel" style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
        <span>${list.length} personne(s) avec une photo de ${esc(anneePhotoMax)} ou plus ancienne — ${avecEmail.length} avec une adresse mail connue.</span>
        <button class="btn" id="btn-demander-renouvellement">Envoyer une demande de renouvellement (${avecEmail.length})</button>
      </div>
    `;
    document.getElementById("btn-demander-renouvellement").addEventListener("click", () => envoyerDemandeRenouvellement(avecEmail, anneePhotoMax));
  } else {
    panelRenouvellement.style.display = "none";
    panelRenouvellement.innerHTML = "";
  }
  if (!list.length) { grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">Aucun résultat pour ces critères.</div>`; state.lastTrombiSummary = []; state.lastTrombiRawList = []; return; }
  state.lastTrombiRawList = list;
  state.lastTrombiSummary = list.map((p) => ({
    nom: `${p.prenom} ${p.nom}`,
    details: [
      p.taille_cm ? p.taille_cm + " cm" : "",
      p.age ? p.age + " ans" : "",
      p.metier || "",
      p.permis_conduire ? "Permis " + (p.types_permis || "oui") : "",
      p.telephone || "",
    ].filter(Boolean).join(" · "),
  }));
  grid.innerHTML = list.map((p) => {
    // priorité à une photo taguée "portrait" dans les documents si elle existe, sinon photo_url principale
    const photo = p._portraitUrl || p.photo_url;
    return `
    <div class="person-card">
      <div class="photo" style="${photo ? `background-image:url('${esc(photo)}')` : ""}">${photo ? "" : ""}</div>
      <div class="info">
        <div class="name">${esc(p.prenom)} ${esc(p.nom)}</div>
        <div class="details">
          ${p.taille_cm ? "Taille: " + p.taille_cm + " cm<br>" : ""}
          ${p.age ? "Âge: " + p.age + " ans" + esc(ageEstimeAujourdhuiTexte(p)) + "<br>" : ""}
          ${p.adresse ? "Habite: " + esc(p.adresse) + "<br>" : ""}
          ${p.metier ? "Métier: " + esc(p.metier) + "<br>" : ""}
          ${p.permis_conduire ? "Permis: " + (p.types_permis || "oui") + "<br>" : ""}
          ${p.telephone ? "Tél: " + esc(p.telephone) + "<br>" : ""}
          ${p.created_at ? "Sur le site depuis : " + esc(dateFr(p.created_at)) : ""}
        </div>
        <span class="badge ${p.type_personne}">${p.type_personne === "comedien" ? "Comédien" : p.type_personne === "figurant" ? "Figurant" : "Comédien+Fig."}</span>
      </div>
    </div>
  `;
  }).join("");
}

// Tri du trombinoscope général
function codePostalDe(adresse) {
  const m = (adresse || "").match(/\b(\d{5})\b/);
  return m ? m[1] : "";
}
function trierTrombi(list, tri) {
  const l = list.slice();
  const nomDe = (p) => `${p.nom || ""} ${p.prenom || ""}`.toLowerCase();
  const parNom = (a, b) => nomDe(a).localeCompare(nomDe(b), "fr");
  const date = (p) => (p.created_at ? new Date(p.created_at).getTime() : 0);
  const age = (p) => (p.age === null || p.age === undefined || p.age === "" ? null : Number(p.age));
  const sansValeurALaFin = (va, vb) => (va === null && vb === null ? 0 : va === null ? 1 : vb === null ? -1 : null);
  if (tri === "recents") l.sort((a, b) => date(b) - date(a) || parNom(a, b));
  else if (tri === "anciens") l.sort((a, b) => (date(a) || Infinity) - (date(b) || Infinity) || parNom(a, b));
  else if (tri === "age-croissant" || tri === "age-decroissant") {
    const sens = tri === "age-croissant" ? 1 : -1;
    l.sort((a, b) => { const z = sansValeurALaFin(age(a), age(b)); return (z !== null ? z : sens * (age(a) - age(b))) || parNom(a, b); });
  } else if (tri === "lieu") {
    l.sort((a, b) => {
      const ca = codePostalDe(a.adresse) || null, cb = codePostalDe(b.adresse) || null;
      const z = sansValeurALaFin(ca, cb);
      return (z !== null ? z : ca.localeCompare(cb)) || (a.adresse || "").localeCompare(b.adresse || "", "fr") || parNom(a, b);
    });
  } else if (tri === "genre") {
    const ordre = { Femme: 0, Homme: 1, Enfant: 2 };
    l.sort((a, b) => ((ordre[a.genre] ?? 3) - (ordre[b.genre] ?? 3)) || parNom(a, b));
  } else l.sort(parNom);
  return l;
}

const PLANCHE_LABELS = { pied: "En pied", vehicule: "Véhicule", tenue_chic: "Tenue chic", animal: "Animal", autre: "Autre" };

async function generateTrombinoscopeCategorie(categorie) {
  const { data, error } = await sb
    .from("documents_personne")
    .select("*, personnes(id, nom, prenom, type_personne, telephone)")
    .eq("type_document", "photo")
    .eq("categorie_photo", categorie)
    .order("created_at", { ascending: false });
  if (error) { alert(error.message); return; }
  const list = data || [];

  document.getElementById("trombi-count").textContent = `${list.length} photo(s) — planche "${PLANCHE_LABELS[categorie] || categorie}".`;
  const grid = document.getElementById("trombi-results");
  if (!list.length) { grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">Aucune photo dans cette catégorie pour l'instant. Ajoute des photos "${PLANCHE_LABELS[categorie] || categorie}" depuis la fiche d'une personne.</div>`; state.lastTrombiSummary = []; state.lastTrombiRawList = []; return; }
  state.lastTrombiRawList = list.map((d) => ({
    photo_url: d.fichier_url, prenom: d.personnes ? d.personnes.prenom : "", nom: d.personnes ? d.personnes.nom : "",
    telephone: d.personnes ? d.personnes.telephone : "", libelle: d.libelle || "",
  }));
  state.lastTrombiSummary = list.map((d) => ({
    nom: d.personnes ? `${d.personnes.prenom} ${d.personnes.nom}` : "—",
    details: d.libelle || "",
  }));
  grid.innerHTML = list.map((d) => `
    <div class="person-card">
      <div class="photo" style="${d.fichier_url ? `background-image:url('${esc(d.fichier_url)}')` : ""}">${d.fichier_url ? "" : ""}</div>
      <div class="info">
        <div class="name">${d.personnes ? esc(d.personnes.prenom) + " " + esc(d.personnes.nom) : "—"}</div>
        <div class="details">${esc(d.libelle || "")}</div>
      </div>
    </div>
  `).join("");
}

document.getElementById("btn-trombi-filter").addEventListener("click", generateTrombinoscope);
// Changer le tri relance aussitôt le trombi déjà affiché
document.getElementById("tf-tri").addEventListener("change", () => { if (state.lastTrombiRawList && state.lastTrombiRawList.length) generateTrombinoscope(); });
document.getElementById("btn-trombi-print-reduit").addEventListener("click", () => genererImpressionTrombinoscope("reduit"));
document.getElementById("btn-trombi-print-complet").addEventListener("click", () => genererImpressionTrombinoscope("complet"));

function genererImpressionTrombinoscope(mode) {
  const liste = state.lastTrombiRawList || [];
  if (!liste.length) { alert("Génère d'abord un trombinoscope."); return; }

  const planche = document.getElementById("tf-planche").selectedOptions[0].textContent;
  const estReduit = mode === "reduit";

  const carteHtml = (p) => {
    const photo = p.photo_url || "";
    const lignesDetails = estReduit
      ? ""
      : `
        ${p.telephone ? `<div class="ligne">Tél : ${esc(p.telephone)}</div>` : ""}
        ${p.email ? `<div class="ligne">Mail : ${esc(p.email)}</div>` : ""}
        ${p.taille_cm ? `<div class="ligne">Taille : ${p.taille_cm} cm</div>` : ""}
        ${p.age ? `<div class="ligne">Âge : ${p.age} ans${esc(ageEstimeAujourdhuiTexte(p))}</div>` : ""}
        ${p.adresse ? `<div class="ligne">Habite : ${esc(p.adresse)}</div>` : ""}
        ${p.metier ? `<div class="ligne">Profession : ${esc(p.metier)}</div>` : ""}
        ${p.permis_conduire ? `<div class="ligne">Permis : ${esc(p.types_permis || "oui")}</div>` : ""}
        ${p.experience_parcours ? `<div class="ligne parcours">${esc(p.experience_parcours.slice(0, 110))}${p.experience_parcours.length > 110 ? "…" : ""}</div>` : ""}
        ${p.libelle ? `<div class="ligne">${esc(p.libelle)}</div>` : ""}
      `;
    return `
      <div class="carte">
        ${photo ? `<img src="${esc(photo)}">` : `<div class="pas-photo"></div>`}
        <div class="nom">${esc(p.prenom)} ${esc(p.nom)}</div>
        ${estReduit && p.telephone ? `<div class="ligne">${esc(p.telephone)}</div>` : lignesDetails}
      </div>
    `;
  };

  const win = window.open("", "_blank");
  win.document.write(`
    <html><head><title>Trombinoscope - ${esc(planche)}</title>
    <style>
      @page { margin: 8mm; }
      body{ font-family: Arial, sans-serif; color:#111; }
      h1{ font-size:13px; text-align:center; margin:0 0 8px; }
      .grille{ display:grid; grid-template-columns:repeat(${estReduit ? 5 : 4}, 1fr); gap:${estReduit ? "6px" : "6px"}; }
      .carte{ border:1px solid #999; border-radius:4px; padding:${estReduit ? "4px" : "3px"}; text-align:center; break-inside:avoid; }
      .carte img{ width:100%; height:${estReduit ? "auto" : "95px"}; aspect-ratio:${estReduit ? "3/4" : "auto"}; object-fit:contain; background:#f2f2f2; border-radius:3px; }
      .pas-photo{ width:100%; height:${estReduit ? "auto" : "95px"}; aspect-ratio:${estReduit ? "3/4" : "auto"}; background:#f2f2f2; border-radius:3px; }
      .nom{ font-weight:bold; font-size:${estReduit ? "10px" : "9.5px"}; margin-top:2px; }
      .ligne{ font-size:${estReduit ? "9px" : "7.5px"}; color:#333; line-height:1.15; }
      .ligne.parcours{ font-style:italic; color:#555; text-align:left; margin-top:2px; font-size:7px; }
    </style>
    </head><body>
      <h1>Trombinoscope — ${esc(planche)} (${liste.length} personne${liste.length > 1 ? "s" : ""})</h1>
      <div class="grille">
        ${liste.map(carteHtml).join("")}
      </div>
    </body></html>
  `);
  win.document.close();
  win.focus();

  let dejaImprime = false;
  const lancerImpression = () => { if (!dejaImprime) { dejaImprime = true; win.print(); } };
  const attendreImagesEtImprimer = () => {
    const imgs = Array.from(win.document.images || []);
    if (!imgs.length) { lancerImpression(); return; }
    let restantes = imgs.length;
    const uneImageChargee = () => { restantes -= 1; if (restantes <= 0) lancerImpression(); };
    imgs.forEach((img) => {
      if (img.complete) uneImageChargee();
      else { img.addEventListener("load", uneImageChargee); img.addEventListener("error", uneImageChargee); }
    });
    setTimeout(lancerImpression, 6000); // filet de sécurité
  };
  setTimeout(attendreImagesEtImprimer, 150);
}

document.getElementById("btn-trombi-email").addEventListener("click", () => {
  if (!state.lastTrombiSummary.length) { alert("Génère d'abord un trombinoscope."); return; }
  const planche = document.getElementById("tf-planche").selectedOptions[0].textContent;
  const body = `Trombinoscope — ${planche}\n\n` + state.lastTrombiSummary.map((x) => `${x.nom}${x.details ? " — " + x.details : ""}`).join("\n");
  window.location.href = `mailto:?subject=${encodeURIComponent("Trombinoscope - " + planche)}&body=${encodeURIComponent(body)}`;
});
document.getElementById("btn-trombi-whatsapp").addEventListener("click", () => {
  if (!state.lastTrombiSummary.length) { alert("Génère d'abord un trombinoscope."); return; }
  const planche = document.getElementById("tf-planche").selectedOptions[0].textContent;
  const text = `Trombinoscope — ${planche}\n\n` + state.lastTrombiSummary.map((x) => `${x.nom}${x.details ? " — " + x.details : ""}`).join("\n");
  window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, "_blank");
});
document.getElementById("btn-recherche-intelligente").addEventListener("click", async () => {
  const input = document.getElementById("tf-recherche-libre");
  const mot = input.value.trim().toLowerCase();
  const status = document.getElementById("recherche-intelligente-status");
  if (!mot) { status.textContent = "Tape d'abord un mot-clé dans la recherche libre."; return; }

  status.innerHTML = `<span class="spinner"></span> Recherche des mots liés à "${esc(mot)}"...`;
  try {
    const resultats = await callExtractPdtApi({ type: "elargir_mot_cle", texte: mot });
    const mots = (resultats[0] && resultats[0].mots) ? resultats[0].mots.map((m) => m.toLowerCase()) : [mot];
    state.motsRechercheIntelligente = mots;
    state.derniereRechercheIntelligenteMot = mot;
    status.textContent = `Recherche étendue à : ${mots.join(", ")}`;
    await generateTrombinoscope();
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

document.getElementById("btn-trombi-reset").addEventListener("click", () => {
  document.getElementById("tf-planche").value = "portraits";
  document.getElementById("tf-type-wrapper").style.display = "flex";
  document.getElementById("tf-type").value = "";
  document.getElementById("tf-genre").value = "";
  document.getElementById("tf-tranche-age").value = "";
  document.getElementById("tf-annee-photo-max").value = "";
  document.getElementById("tf-nom").value = "";
  document.getElementById("tf-taille-min").value = "";
  document.getElementById("tf-taille-max").value = "";
  document.getElementById("tf-age-min").value = "";
  document.getElementById("tf-age-max").value = "";
  document.getElementById("tf-permis").checked = false;
  document.getElementById("tf-metier").value = "";
  document.getElementById("tf-competence").value = "";
  document.getElementById("tf-langue").value = "";
  document.getElementById("tf-recherche-libre").value = "";
  document.getElementById("tf-lieu").value = "";
  document.getElementById("tf-annee-entree").value = "";
  document.getElementById("tf-tri").value = "nom";
  document.getElementById("trombi-results").innerHTML = "";
  document.getElementById("trombi-count").textContent = "";
});

// ==========================================================
// FILMS (base comédiens/figurants commune, dépouillement/PDT séparés par film)
// ==========================================================
async function loadFilms() {
  const { data } = await sb.from("films").select("*").order("created_at");
  state.films = data || [];
}

function populateFilmSelect(selectId) {
  const select = document.getElementById(selectId);
  select.innerHTML = state.films.length
    ? state.films.map((f) => `<option value="${f.id}">${esc(f.nom)}</option>`).join("")
    : `<option value="">— Aucun film, crée-en un —</option>`;
  if (state.currentFilmId && state.films.some((f) => f.id === state.currentFilmId)) {
    select.value = state.currentFilmId;
  } else if (state.films.length) {
    state.currentFilmId = state.films[0].id;
    select.value = state.currentFilmId;
    localStorage.setItem("castingFiguration_currentFilmId", state.currentFilmId);
  }
}

async function initFilmSelectors() {
  await loadFilms();
  populateFilmSelect("film-select-depouillement");
  document.getElementById("film-select-depouillement").onchange = (e) => onFilmChange(e.target.value);
  await loadJoursDropdown("liste-jour-select", onListeJourChange);
  await loadJoursDropdown("presence-jour-select", onPresenceJourChange);
  await loadJoursDropdown("emargement-jour-select", onEmargementJourChange);
  await loadJoursDropdown("contrat-jour-select", onContratJourChange);
  await loadJoursDropdown("prepaye-jour-select", onPrepayeJourChange);
  await loadJoursDropdown("recap-admin-jour-select", onRecapAdminJourChange);
  await loadJoursDropdown("hmc-jour-select", onHmcJourChange);
}

async function onFilmChange(newFilmId) {
  state.currentFilmId = newFilmId;
  localStorage.setItem("castingFiguration_currentFilmId", newFilmId || "");
  document.getElementById("film-select-depouillement").value = newFilmId;
  await loadJoursDropdown("depouillement-jour-select", onDepouillementJourChange);
  await loadJoursDropdown("liste-jour-select", onListeJourChange);
  await loadJoursDropdown("presence-jour-select", onPresenceJourChange);
  await loadJoursDropdown("emargement-jour-select", onEmargementJourChange);
  await loadJoursDropdown("contrat-jour-select", onContratJourChange);
  await loadJoursDropdown("prepaye-jour-select", onPrepayeJourChange);
  await loadJoursDropdown("recap-admin-jour-select", onRecapAdminJourChange);
  await loadJoursDropdown("hmc-jour-select", onHmcJourChange);
  await loadFilmDocuments(newFilmId);
}

async function createNouveauFilm() {
  const nom = prompt("Nom du film (ex: LEDR2, Nouveau projet...)");
  if (!nom) return;
  const description = prompt("Description (optionnel)") || null;
  const { data, error } = await sb.from("films").insert({ nom, description }).select().single();
  if (error) { alert(error.message); return; }
  await loadFilms();
  populateFilmSelect("film-select-depouillement");
  await onFilmChange(data.id);
}
document.getElementById("btn-new-film-depouillement").addEventListener("click", createNouveauFilm);
document.getElementById("btn-infos-film").addEventListener("click", openInfosFilmModal);

async function openInfosFilmModal() {
  if (!state.currentFilmId) { alert("Choisis d'abord un film."); return; }
  const film = state.films.find((f) => f.id === state.currentFilmId);
  if (!film) return;
  openModal(`
    <span class="close-x" onclick="closeModalAvecConfirmation()">✕</span>
    <h2>Infos du film — ${esc(film.nom)}</h2>
    <div style="font-size:12px; color:var(--text-muted); margin-bottom:12px;">Ces informations servent notamment à générer la feuille d'émargement.</div>
    <div class="field-row">
      <div class="field"><label>Nom de la production</label><input type="text" id="f-nom-production" value="${esc(film.nom_production)}"></div>
      <div class="field"><label>Réalisateur</label><input type="text" id="f-realisateur" value="${esc(film.realisateur)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Adresse de la production</label><input type="text" id="f-adresse-production" value="${esc(film.adresse_production)}"></div>
      <div class="field"><label>Téléphone de la production</label><input type="text" id="f-telephone-production" value="${esc(film.telephone_production)}"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Directeur / Directrice de production</label><input type="text" id="f-directeur-production" value="${esc(film.directeur_production)}"></div>
    </div>
    <fieldset>
      <legend>Infos légales (pour les contrats)</legend>
      <div class="field-row">
        <div class="field"><label>Forme juridique</label><input type="text" id="f-forme-juridique" value="${esc(film.forme_juridique)}" placeholder="ex SARL"></div>
        <div class="field"><label>Capital social</label><input type="text" id="f-capital-social" value="${esc(film.capital_social)}" placeholder="ex 45 000 Euros"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>RCS</label><input type="text" id="f-rcs" value="${esc(film.rcs)}" placeholder="ex RCS Tours 502 529 472"></div>
        <div class="field"><label>SIRET</label><input type="text" id="f-siret" value="${esc(film.siret)}"></div>
        <div class="field"><label>Code APE</label><input type="text" id="f-code-ape" value="${esc(film.code_ape)}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>N° objet (agrément)</label><input type="text" id="f-numero-objet" value="${esc(film.numero_objet)}"></div>
      </div>
    </fieldset>
    <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:14px;">
      <button class="btn secondary" onclick="closeModalAvecConfirmation()">Annuler</button>
      <button class="btn" id="btn-save-infos-film">Enregistrer</button>
    </div>
  `);
  document.getElementById("btn-save-infos-film").addEventListener("click", async () => {
    const maj = {
      nom_production: document.getElementById("f-nom-production").value,
      realisateur: document.getElementById("f-realisateur").value,
      adresse_production: document.getElementById("f-adresse-production").value,
      telephone_production: document.getElementById("f-telephone-production").value,
      directeur_production: document.getElementById("f-directeur-production").value,
      forme_juridique: document.getElementById("f-forme-juridique").value,
      capital_social: document.getElementById("f-capital-social").value,
      rcs: document.getElementById("f-rcs").value,
      siret: document.getElementById("f-siret").value,
      code_ape: document.getElementById("f-code-ape").value,
      numero_objet: document.getElementById("f-numero-objet").value,
    };
    const { error } = await sb.from("films").update(maj).eq("id", state.currentFilmId);
    if (error) { alert("Erreur : " + error.message); return; }
    await loadFilms();
    closeModal();
  });
}


// ==========================================================
// DOCUMENTS DU FILM (bible, PDT, scénario)
// ==========================================================
async function loadFilmDocuments(filmId) {
  const listEl = document.getElementById("film-documents-list");
  if (!filmId) { listEl.innerHTML = ""; return; }
  const { data } = await sb.from("film_documents").select("*").eq("film_id", filmId).order("created_at", { ascending: false });
  const docs = data || [];
  const labels = { bible: "Bible", pdt: "PDT", scenario: "Scénario", depouillement: "Dépouillement", liste_figurants: "Liste figurants" };
  if (!docs.length) { listEl.innerHTML = `<div style="font-size:12px; color:var(--text-muted);">Aucun document importé pour ce film.</div>`; return; }
  listEl.innerHTML = docs.map((d) => `
    <div class="doc-item">
      <span class="type-tag">${labels[d.type_document] || d.type_document}</span>
      <a href="${esc(d.fichier_url)}" target="_blank">${esc(d.nom_fichier || d.fichier_url)}</a>
      ${d.type_document === "scenario" && d.contenu_extrait ? `<button type="button" class="btn-icon" onclick="showScenarioContent('${d.id}')">Voir séquences</button>` : ""}
      ${d.type_document === "depouillement" && d.contenu_extrait ? `<button type="button" class="btn-icon" onclick="renderDepouillementImportReview(state.filmDocumentsCache.find(x => x.id === '${d.id}').contenu_extrait)">Revoir / réimporter</button>` : ""}
      ${d.type_document === "liste_figurants" && d.contenu_extrait ? `<button type="button" class="btn-icon" onclick="renderListeFigurantsImportReview(state.filmDocumentsCache.find(x => x.id === '${d.id}').contenu_extrait)">Revoir / réimporter</button>` : ""}
      <button class="btn-icon" onclick="deleteFilmDocument('${d.id}', '${filmId}')">Supprimer</button>
    </div>
  `).join("");
  // stocker pour affichage rapide du contenu extrait
  state.filmDocumentsCache = docs;
}

async function deleteFilmDocument(docId, filmId) {
  if (!confirm("Supprimer ce document ?")) return;
  await sb.from("film_documents").delete().eq("id", docId);
  await loadFilmDocuments(filmId);
}

function showScenarioContent(docId) {
  const doc = (state.filmDocumentsCache || []).find((d) => d.id === docId);
  if (!doc || !doc.contenu_extrait) return;
  const sequences = doc.contenu_extrait;
  openModal(`
    <span class="close-x" onclick="closeModal()">×</span>
    <h2>Séquences extraites du scénario</h2>
    <table class="role-table">
      <thead><tr><th>N°</th><th>Décor</th><th>Résumé</th></tr></thead>
      <tbody>
        ${sequences.map((s) => `<tr><td>${esc(s.numero)}</td><td>${esc(s.decor)}</td><td>${esc(s.resume)}</td></tr>`).join("")}
      </tbody>
    </table>
    <div style="display:flex; justify-content:flex-end; margin-top:14px;">
      <button class="btn secondary" onclick="closeModal()">Fermer</button>
    </div>
  `);
}

document.getElementById("upload-bible").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !state.currentFilmId) { if (!state.currentFilmId) alert("Choisis d'abord un film."); return; }
  const status = document.getElementById("film-documents-status");
  status.innerHTML = `<span class="spinner"></span> Envoi de la bible...`;
  try {
    const url = await uploadToStorage(file, "bible");
    await sb.from("film_documents").insert({ film_id: state.currentFilmId, type_document: "bible", nom_fichier: file.name, fichier_url: url });
    status.textContent = "Bible importée.";
    await loadFilmDocuments(state.currentFilmId);
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

// Convertit un fichier Excel/CSV en texte (toutes les feuilles) pour l'envoyer à l'IA
async function excelFileToText(file) {
  const arrayBuffer = await file.arrayBuffer();
  const workbook = XLSX.read(arrayBuffer, { type: "array" });
  let text = "";
  workbook.SheetNames.forEach((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const csv = XLSX.utils.sheet_to_csv(sheet);
    text += `--- Feuille : ${sheetName} ---\n${csv}\n\n`;
  });
  return text;
}

// Appel sécurisé à l'API d'extraction : gère les réponses non-JSON (timeout, erreur serveur HTML...)
async function callExtractPdtApi(payload) {
  const res = await fetch("/api/extract-pdt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let json;
  try {
    json = await res.json();
  } catch (e) {
    throw new Error(`Le serveur a mis trop de temps à répondre ou a renvoyé une erreur inattendue (code ${res.status}). Réessaie, ou avec un fichier/morceau plus petit.`);
  }
  if (json.error) throw new Error(json.error);
  return json.extracted || [];
}

// Analyse un fichier (PDF découpé en morceaux de pages, ou Excel/CSV en un seul appel) et fusionne les résultats
// ==========================================================
// LECTURE EXCEL SANS IA (gratuite, instantanée, basée sur les en-têtes de colonnes)
// ==========================================================
function normaliserEnTete(s) {
  return (s || "").toString().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function trouverColonne(entetes, motsCles) {
  for (let i = 0; i < entetes.length; i++) {
    for (const mot of motsCles) {
      const re = new RegExp("\\b" + mot + "\\b");
      if (re.test(entetes[i])) return i;
    }
  }
  return -1;
}

// Lit toutes les feuilles d'un fichier Excel/CSV et reconnaît les colonnes selon les mots-clés fournis
async function parseExcelSansIA(file, colonnesAttendues) {
  const arrayBuffer = await file.arrayBuffer();
  const workbook = XLSX.read(arrayBuffer, { type: "array" });
  let resultats = [];
  workbook.SheetNames.forEach((sheetName) => {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" });
    if (!rows.length) return;

    let headerRowIdx = -1;
    let colIndices = {};
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const entetes = (rows[r] || []).map(normaliserEnTete);
      const indices = {};
      let nbTrouvees = 0;
      for (const [champ, motsCles] of Object.entries(colonnesAttendues)) {
        const idx = trouverColonne(entetes, motsCles);
        if (idx !== -1) { indices[champ] = idx; nbTrouvees++; }
      }
      if (nbTrouvees >= 2) { headerRowIdx = r; colIndices = indices; break; }
    }
    if (headerRowIdx === -1) return; // aucun tableau reconnaissable sur cette feuille

    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      if (row.every((c) => c === "" || c === undefined || c === null)) continue;
      const obj = {};
      for (const [champ, idx] of Object.entries(colIndices)) {
        obj[champ] = row[idx] !== undefined && row[idx] !== null ? String(row[idx]).trim() : "";
      }
      if (Object.values(obj).some((v) => v)) resultats.push(obj);
    }
  });
  return resultats;
}

const COLONNES_PDT = {
  jour_tournage: ["jour", "jr"],
  date_tournage: ["date"],
  decor: ["decor", "lieu"],
  sequences: ["sequence", "seq", "sequences"],
};
const COLONNES_DEPOUILLEMENT = {
  jour_tournage: ["jour", "jr"],
  type_role: ["type"],
  sequence: ["sequence", "seq"],
  nom_personnage: ["personnage", "role", "figurant"],
};
const COLONNES_LISTE_FIGURANTS = {
  jour_tournage: ["jour", "jr"],
  nom: ["nom"],
  prenom: ["prenom"],
  telephone: ["tel", "telephone", "portable", "gsm"],
  email: ["mail", "email", "courriel"],
  role: ["role", "personnage"],
};

async function analyserDocumentParMorceaux(file, type, statusEl, ajusterPages) {
  const isExcelOrCsv = /\.(xlsx|xls|csv)$/i.test(file.name) || file.type.includes("sheet") || file.type.includes("csv") || file.type.includes("excel");

  if (isExcelOrCsv) {
    const texteComplet = await excelFileToText(file);
    const lignes = texteComplet.split("\n");
    const LIGNES_PAR_MORCEAU = 40;

    if (lignes.length <= LIGNES_PAR_MORCEAU) {
      statusEl.innerHTML = `<span class="spinner"></span> Analyse en cours...`;
      return await callExtractPdtApi({ type, texte: texteComplet });
    }

    const nbMorceaux = Math.ceil(lignes.length / LIGNES_PAR_MORCEAU);
    let tousLesResultatsExcel = [];
    for (let c = 0; c < nbMorceaux; c++) {
      const debut = c * LIGNES_PAR_MORCEAU;
      const fin = Math.min(debut + LIGNES_PAR_MORCEAU, lignes.length);
      statusEl.innerHTML = `<span class="spinner"></span> Analyse : lignes ${debut + 1} à ${fin} sur ${lignes.length}...`;
      const morceauTexte = lignes.slice(debut, fin).join("\n");
      const resultats = await callExtractPdtApi({ type, texte: morceauTexte });
      tousLesResultatsExcel = tousLesResultatsExcel.concat(resultats);
    }
    return tousLesResultatsExcel;
  }

  // PDF : découpage en petits morceaux de pages pour rester sous la limite de temps du serveur
  const arrayBuffer = await file.arrayBuffer();
  const srcDoc = await PDFLib.PDFDocument.load(arrayBuffer);
  const totalPages = srcDoc.getPageCount();
  const CHUNK_SIZE = 2;
  const nbChunks = Math.ceil(totalPages / CHUNK_SIZE);

  let tousLesResultats = [];
  for (let c = 0; c < nbChunks; c++) {
    const startPage = c * CHUNK_SIZE;
    const endPage = Math.min(startPage + CHUNK_SIZE, totalPages);
    statusEl.innerHTML = `<span class="spinner"></span> Analyse : pages ${startPage + 1} à ${endPage} sur ${totalPages}...`;

    const chunkDoc = await PDFLib.PDFDocument.create();
    const indices = [];
    for (let p = startPage; p < endPage; p++) indices.push(p);
    const copiedPages = await chunkDoc.copyPages(srcDoc, indices);
    copiedPages.forEach((p) => chunkDoc.addPage(p));
    const chunkBytes = await chunkDoc.save();
    const chunkBase64 = btoa(String.fromCharCode(...new Uint8Array(chunkBytes)));

    const resultats = await callExtractPdtApi({ pdfBase64: chunkBase64, type });
    const ajustes = ajusterPages ? resultats.map((r) => ajusterPages(r, startPage)) : resultats;
    tousLesResultats = tousLesResultats.concat(ajustes);
  }
  return tousLesResultats;
}

document.getElementById("upload-pdt").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !state.currentFilmId) { if (!state.currentFilmId) alert("Choisis d'abord un film."); return; }
  const status = document.getElementById("film-documents-status");
  const isExcel = /\.(xlsx|xls|csv)$/i.test(file.name);
  try {
    const url = await uploadToStorage(file, "pdt");
    let extracted;
    if (isExcel) {
      status.innerHTML = `<span class="spinner"></span> Lecture du fichier (sans IA)...`;
      extracted = await parseExcelSansIA(file, COLONNES_PDT);
      if (!extracted.length) { status.textContent = "Aucune colonne reconnue dans ce fichier (attendu : Jour, Date, Décor, Séquences). Vérifie les en-têtes."; return; }
    } else {
      extracted = await analyserDocumentParMorceaux(file, "pdt", status);
    }
    await sb.from("film_documents").insert({ film_id: state.currentFilmId, type_document: "pdt", nom_fichier: file.name, fichier_url: url, contenu_extrait: extracted });
    status.textContent = `PDT lu — ${extracted.length} jour(s) trouvé(s). Vérifie et importe ci-dessous.`;
    renderPdtReview(extracted);
    await loadFilmDocuments(state.currentFilmId);
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

document.getElementById("upload-scenario").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !state.currentFilmId) { if (!state.currentFilmId) alert("Choisis d'abord un film."); return; }
  const status = document.getElementById("film-documents-status");
  try {
    const url = await uploadToStorage(file, "scenario");
    const extracted = await analyserDocumentParMorceaux(file, "scenario", status, (s, startPage) => ({
      ...s,
      page_debut: s.page_debut ? Number(s.page_debut) + startPage : null,
      page_fin: s.page_fin ? Number(s.page_fin) + startPage : null,
    }));
    await sb.from("film_documents").insert({ film_id: state.currentFilmId, type_document: "scenario", nom_fichier: file.name, fichier_url: url, contenu_extrait: extracted });
    status.textContent = `Scénario analysé — ${extracted.length} séquence(s) trouvée(s). Clique "Voir séquences" dans la liste ci-dessous pour les consulter.`;
    await loadFilmDocuments(state.currentFilmId);
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

document.getElementById("upload-depouillement").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !state.currentFilmId) { if (!state.currentFilmId) alert("Choisis d'abord un film."); return; }
  const status = document.getElementById("film-documents-status");
  const isExcel = /\.(xlsx|xls|csv)$/i.test(file.name);
  try {
    const url = await uploadToStorage(file, "depouillement");
    let extracted;
    if (isExcel) {
      status.innerHTML = `<span class="spinner"></span> Lecture du fichier (sans IA)...`;
      extracted = await parseExcelSansIA(file, COLONNES_DEPOUILLEMENT);
      extracted = extracted.map((r) => ({ ...r, type_role: deviserTypeRole(r.type_role) }));
      if (!extracted.length) { status.textContent = "Aucune colonne reconnue dans ce fichier (attendu : Jour, Type, Séquence, Personnage). Vérifie les en-têtes."; return; }
    } else {
      extracted = await analyserDocumentParMorceaux(file, "depouillement", status);
    }
    await sb.from("film_documents").insert({ film_id: state.currentFilmId, type_document: "depouillement", nom_fichier: file.name, fichier_url: url, contenu_extrait: extracted });
    status.textContent = `Dépouillement lu — ${extracted.length} rôle(s) trouvé(s). Vérifie et importe ci-dessous.`;
    await loadJours();
    renderDepouillementImportReview(extracted);
    await loadFilmDocuments(state.currentFilmId);
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

document.getElementById("upload-liste-figurants").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file || !state.currentFilmId) { if (!state.currentFilmId) alert("Choisis d'abord un film."); return; }
  const status = document.getElementById("film-documents-status");
  const isExcel = /\.(xlsx|xls|csv)$/i.test(file.name);
  try {
    const url = await uploadToStorage(file, "liste-figurants");
    let extracted;
    if (isExcel) {
      status.innerHTML = `<span class="spinner"></span> Lecture du fichier (sans IA)...`;
      extracted = await parseExcelSansIA(file, COLONNES_LISTE_FIGURANTS);
      if (!extracted.length) { status.textContent = "Aucune colonne reconnue dans ce fichier (attendu : Jour, Nom, Prénom, Tél, Mail, Rôle). Vérifie les en-têtes."; return; }
    } else {
      extracted = await analyserDocumentParMorceaux(file, "liste_figurants", status);
    }
    await sb.from("film_documents").insert({ film_id: state.currentFilmId, type_document: "liste_figurants", nom_fichier: file.name, fichier_url: url, contenu_extrait: extracted });
    status.textContent = `Liste lue — ${extracted.length} figurant(s) trouvé(s) sur les différents jours. Vérifie et importe ci-dessous.`;
    await loadJours();
    if (!state.personnes.length) await loadPersonnes();
    renderListeFigurantsImportReview(extracted);
    await loadFilmDocuments(state.currentFilmId);
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
});

function deviserTypeRole(roleTexte) {
  const t = (roleTexte || "").toLowerCase();
  if (t.includes("parlante") || t.includes("parlant")) return "silhouette_parlante";
  if (t.includes("enfant")) return "enfant";
  if (t.includes("cascade")) return "cascadeur";
  if (t.includes("petit")) return "petit_role";
  return "silhouette";
}

function renderListeFigurantsImportReview(lignes) {
  const container = document.getElementById("liste-figurants-review-container");
  if (!lignes || !lignes.length) { container.style.display = "none"; return; }
  container.style.display = "block";

  function trouverPersonne(nom, prenom) {
    const n = (nom || "").trim().toLowerCase();
    const p = (prenom || "").trim().toLowerCase();
    return state.personnes.find((x) => (x.nom || "").trim().toLowerCase() === n && (x.prenom || "").trim().toLowerCase() === p);
  }

  container.innerHTML = `
    <div class="filter-panel">
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:8px;">Vérifie la liste avant d'importer. Les personnes déjà connues seront liées à leur fiche existante ; les nouvelles seront automatiquement créées dans la base Comédiens/Figurants (type "figurant") avec leurs coordonnées. Les jours doivent déjà exister :</div>
      <table class="role-table">
        <thead><tr><th><input type="checkbox" id="figu-check-all" checked></th><th>Jour</th><th>Nom</th><th>Prénom</th><th>Tél</th><th>Mail</th><th>Rôle</th><th>Statut</th></tr></thead>
        <tbody>
          ${lignes.map((l, i) => {
            const jourMatch = state.jours.find((j) => j.jour_tournage.toLowerCase() === (l.jour_tournage || "").toLowerCase());
            const personneMatch = trouverPersonne(l.nom, l.prenom);
            return `
            <tr>
              <td><input type="checkbox" class="figu-row-check" data-idx="${i}" ${jourMatch ? "checked" : "disabled"}></td>
              <td>${esc(l.jour_tournage)}</td>
              <td>${esc(l.nom)}</td>
              <td>${esc(l.prenom)}</td>
              <td>${esc(l.telephone)}</td>
              <td>${esc(l.email)}</td>
              <td>${esc(l.role)}</td>
              <td>${!jourMatch ? "Jour à créer d'abord" : personneMatch ? "Personne existante" : "Nouvelle personne"}</td>
            </tr>
          `;
          }).join("")}
        </tbody>
      </table>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:10px;">
        <button class="btn secondary" id="btn-figu-cancel">Annuler</button>
        <button class="btn" id="btn-figu-import">Importer les figurants sélectionnés</button>
      </div>
    </div>
  `;
  document.getElementById("figu-check-all").addEventListener("change", (e) => {
    document.querySelectorAll(".figu-row-check:not(:disabled)").forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById("btn-figu-cancel").addEventListener("click", () => { container.style.display = "none"; container.innerHTML = ""; });
  document.getElementById("btn-figu-import").addEventListener("click", async () => {
    const selected = Array.from(document.querySelectorAll(".figu-row-check:checked")).map((c) => lignes[Number(c.dataset.idx)]);
    if (!selected.length) { alert("Sélectionne au moins une ligne."); return; }
    const btn = document.getElementById("btn-figu-import");
    btn.disabled = true;
    btn.textContent = "Import en cours...";
    let imported = 0;
    for (const l of selected) {
      const jourMatch = state.jours.find((j) => j.jour_tournage.toLowerCase() === (l.jour_tournage || "").toLowerCase());
      if (!jourMatch) continue;
      let personne = trouverPersonne(l.nom, l.prenom);
      if (!personne) {
        const { data: nouvellePersonne, error: errPersonne } = await sb.from("personnes").insert({
          type_personne: "figurant",
          nom: l.nom || "",
          prenom: l.prenom || "",
          telephone: l.telephone || null,
          email: l.email || null,
        }).select().single();
        if (!errPersonne) {
          personne = nouvellePersonne;
          state.personnes.push(personne);
        }
      }
      await sb.from("depouillement_roles").insert({
        jour_id: jourMatch.id,
        personne_id: personne ? personne.id : null,
        type_role: deviserTypeRole(l.role),
        nom_personnage: l.role || "",
        photo_url_snapshot: personne ? personne.photo_url : null,
      });
      imported++;
    }
    container.style.display = "none";
    container.innerHTML = "";
    if (state.currentDepouillementJourId) await renderDepouillement(state.currentDepouillementJourId);
    alert(`${imported} figurant(s) importé(s) avec succès (nouvelles fiches créées si besoin).`);
  });
}

function renderDepouillementImportReview(roles) {
  const container = document.getElementById("depouillement-review-container");
  if (!roles || !roles.length) { container.style.display = "none"; return; }
  container.style.display = "block";
  const roleLabels = Object.fromEntries(ROLE_TYPES.map((r) => [r.value, r.label]));
  container.innerHTML = `
    <div class="filter-panel">
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:8px;">Vérifie les rôles détectés dans le dépouillement avant de les importer. Les jours doivent déjà exister (crée-les d'abord si besoin) :</div>
      <table class="role-table">
        <thead><tr><th><input type="checkbox" id="depo-check-all" checked></th><th>Jour</th><th>Type</th><th>Séquence</th><th>Personnage</th><th>Jour trouvé ?</th></tr></thead>
        <tbody>
          ${roles.map((r, i) => {
            const jourMatch = state.jours.find((j) => j.jour_tournage.toLowerCase() === (r.jour_tournage || "").toLowerCase());
            return `
            <tr>
              <td><input type="checkbox" class="depo-row-check" data-idx="${i}" ${jourMatch ? "checked" : "disabled"}></td>
              <td>${esc(r.jour_tournage)}</td>
              <td>${roleLabels[r.type_role] || esc(r.type_role)}</td>
              <td>${esc(r.sequence)}</td>
              <td>${esc(r.nom_personnage)}</td>
              <td>${jourMatch ? "✓" : "Attention : à créer d'abord"}</td>
            </tr>
          `;
          }).join("")}
        </tbody>
      </table>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:10px;">
        <button class="btn secondary" id="btn-depo-cancel">Annuler</button>
        <button class="btn" id="btn-depo-import">Importer les rôles sélectionnés</button>
      </div>
    </div>
  `;
  document.getElementById("depo-check-all").addEventListener("change", (e) => {
    document.querySelectorAll(".depo-row-check:not(:disabled)").forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById("btn-depo-cancel").addEventListener("click", () => { container.style.display = "none"; container.innerHTML = ""; });
  document.getElementById("btn-depo-import").addEventListener("click", async () => {
    const selected = Array.from(document.querySelectorAll(".depo-row-check:checked")).map((c) => roles[Number(c.dataset.idx)]);
    if (!selected.length) { alert("Sélectionne au moins un rôle."); return; }
    const btn = document.getElementById("btn-depo-import");
    btn.disabled = true;
    btn.textContent = "Import en cours...";
    let imported = 0;
    for (const r of selected) {
      const jourMatch = state.jours.find((j) => j.jour_tournage.toLowerCase() === (r.jour_tournage || "").toLowerCase());
      if (!jourMatch) continue;
      await sb.from("depouillement_roles").insert({
        jour_id: jourMatch.id,
        type_role: r.type_role,
        sequence: r.sequence,
        nom_personnage: r.nom_personnage,
      });
      imported++;
    }
    container.style.display = "none";
    container.innerHTML = "";
    if (state.currentDepouillementJourId) await renderDepouillement(state.currentDepouillementJourId);
    alert(`${imported} rôle(s) importé(s) avec succès.`);
  });
}

function renderPdtReview(jours) {
  const container = document.getElementById("pdt-review-container");
  if (!jours || !jours.length) { container.style.display = "none"; return; }
  container.style.display = "block";
  container.innerHTML = `
    <div class="filter-panel">
      <div style="font-size:13px; color:var(--text-muted); margin-bottom:8px;">Vérifie les jours détectés dans le PDT avant de les importer dans le dépouillement :</div>
      <table class="role-table">
        <thead><tr><th><input type="checkbox" id="pdt-check-all" checked></th><th>Jour</th><th>Date</th><th>Décor</th><th>Séquences</th></tr></thead>
        <tbody>
          ${jours.map((j, i) => `
            <tr>
              <td><input type="checkbox" class="pdt-row-check" data-idx="${i}" checked></td>
              <td>${esc(j.jour_tournage)}</td>
              <td>${esc(j.date_tournage)}</td>
              <td>${esc(j.decor)}</td>
              <td>${esc(j.sequences)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      <div style="display:flex; justify-content:flex-end; gap:10px; margin-top:10px;">
        <button class="btn secondary" id="btn-pdt-cancel">Annuler</button>
        <button class="btn" id="btn-pdt-import">Importer les jours sélectionnés</button>
      </div>
    </div>
  `;
  document.getElementById("pdt-check-all").addEventListener("change", (e) => {
    document.querySelectorAll(".pdt-row-check").forEach((c) => { c.checked = e.target.checked; });
  });
  document.getElementById("btn-pdt-cancel").addEventListener("click", () => { container.style.display = "none"; container.innerHTML = ""; });
  document.getElementById("btn-pdt-import").addEventListener("click", async () => {
    const selected = Array.from(document.querySelectorAll(".pdt-row-check:checked")).map((c) => jours[Number(c.dataset.idx)]);
    if (!selected.length) { alert("Sélectionne au moins un jour."); return; }
    const btn = document.getElementById("btn-pdt-import");
    btn.disabled = true;
    btn.textContent = "Import en cours...";
    for (const j of selected) {
      await sb.from("depouillement_jours").insert({
        jour_tournage: j.jour_tournage,
        date_tournage: j.date_tournage || null,
        sequences: [j.sequences, j.decor].filter(Boolean).join(" — "),
        film_id: state.currentFilmId,
      });
    }
    container.style.display = "none";
    container.innerHTML = "";
    await loadJoursDropdown("depouillement-jour-select", onDepouillementJourChange);
    alert(`${selected.length} jour(s) importé(s) avec succès.`);
  });
}

// ==========================================================
// JOURS DE TOURNAGE (partagé Dépouillement / HMC, filtrés par film actif)
// ==========================================================
async function loadJours() {
  let query = sb.from("depouillement_jours").select("*").order("jour_tournage");
  if (state.currentFilmId) query = query.eq("film_id", state.currentFilmId);
  const { data } = await query;
  state.jours = data || [];
}
async function loadJoursDropdown(selectId, onChange) {
  await loadJours();
  const select = document.getElementById(selectId);
  const prevValue = select.value;
  select.innerHTML = `<option value="">— Choisir un jour de tournage —</option>` +
    state.jours.map((j) => `<option value="${j.id}">${esc(j.jour_tournage)}${j.date_tournage ? " — " + j.date_tournage : ""}</option>`).join("");
  select.onchange = () => onChange(select.value);
  if (prevValue && state.jours.find((j) => j.id === prevValue)) { select.value = prevValue; onChange(prevValue); }
  else { onChange(""); }
}

async function createNouveauJour() {
  if (!state.currentFilmId) { alert("Choisis ou crée d'abord un film avant d'ajouter un jour de tournage."); return; }
  const jour_tournage = prompt("Nom du jour de tournage (ex: J20)");
  if (!jour_tournage) return;
  const date_tournage = prompt("Date de tournage (AAAA-MM-JJ), optionnel") || null;
  const sequences = prompt("Séquences prévues ce jour (optionnel)") || null;
  const { error } = await sb.from("depouillement_jours").insert({ jour_tournage, date_tournage, sequences, film_id: state.currentFilmId });
  if (error) { alert(error.message); return; }
  await loadJoursDropdown("depouillement-jour-select", onDepouillementJourChange);
  await loadJoursDropdown("hmc-jour-select", onHmcJourChange);
}
document.getElementById("btn-new-jour").addEventListener("click", createNouveauJour);


// ==========================================================
// ONGLET DEPOUILLEMENT
// ==========================================================
async function onDepouillementJourChange(jourId) {
  state.currentDepouillementJourId = jourId || null;
  const container = document.getElementById("depouillement-content");
  if (!jourId) { container.innerHTML = `<div class="empty-state">Choisis ou crée un jour de tournage.</div>`; return; }
  await renderDepouillement(jourId);
}

async function onListeJourChange(jourId) {
  const container = document.getElementById("liste-jour-content");
  if (!jourId) { container.innerHTML = `<div class="empty-state"><div class="big"></div>Choisis un jour de tournage.</div>`; return; }
  await renderListeJour(jourId);
}

async function onPresenceJourChange(jourId) {
  state.currentPresenceJourId = jourId || null;
  const container = document.getElementById("presence-content");
  if (!jourId) { container.innerHTML = `<div class="empty-state">Choisis un jour de tournage.</div>`; document.getElementById("presence-count").textContent = ""; return; }
  await renderPresenceJour(jourId);
}

// ==========================================================
// ÉMARGEMENT (bordereau d'émargement, même modèle pour tous les films)
// ==========================================================
const JOURS_SEMAINE_FR = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS_FR = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

function formaterDateFr(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d.getTime())) return dateStr;
  return `${JOURS_SEMAINE_FR[d.getDay()]} ${d.getDate()} ${MOIS_FR[d.getMonth()]} ${d.getFullYear()}`;
}

async function onEmargementJourChange(jourId) {
  state.currentEmargementJourId = jourId || null;
  const container = document.getElementById("emargement-content");
  const status = document.getElementById("emargement-status");
  if (!jourId) { container.innerHTML = `<div class="empty-state">Choisis un jour de tournage.</div>`; status.textContent = ""; return; }
  await renderEmargement(jourId);
}

async function renderEmargement(jourId) {
  const container = document.getElementById("emargement-content");
  const status = document.getElementById("emargement-status");
  const film = state.films.find((f) => f.id === state.currentFilmId);
  if (!film || !film.nom_production || !film.realisateur) {
    status.innerHTML = `Pense à renseigner les <strong>infos du film</strong> (nom de production, réalisateur...) via le bouton en haut, pour que la feuille soit complète.`;
  } else {
    status.textContent = "";
  }

  const jour = state.jours.find((j) => j.id === jourId);
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];

  const lignes = list.map((r) => {
    let nom = "", prenom = "", tel = "";
    if (r.personne_id) {
      const p = state.personnes.find((x) => x.id === r.personne_id);
      if (p) { nom = p.nom; prenom = p.prenom; tel = p.telephone || ""; }
    }
    if (!nom && !prenom) prenom = r.nom_personnage || "";
    return { nom, prenom, tel };
  });

  container.innerHTML = `
    <table class="role-table">
      <thead><tr><th>N.</th><th>Nom</th><th>Prénom</th><th>Téléphone</th></tr></thead>
      <tbody>
        ${lignes.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.nom)}</td><td>${esc(l.prenom)}</td><td>${esc(l.tel)}</td></tr>`).join("")}
      </tbody>
    </table>
  `;
}

document.getElementById("btn-emargement-print").addEventListener("click", async () => {
  const jourId = state.currentEmargementJourId;
  if (!jourId) { alert("Choisis d'abord un jour de tournage."); return; }
  const film = state.films.find((f) => f.id === state.currentFilmId);
  const jour = state.jours.find((j) => j.id === jourId);
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];
  const lignes = list.map((r) => {
    let nom = "", prenom = "", tel = "";
    if (r.personne_id) {
      const p = state.personnes.find((x) => x.id === r.personne_id);
      if (p) { nom = p.nom; prenom = p.prenom; tel = p.telephone || ""; }
    }
    if (!nom && !prenom) prenom = r.nom_personnage || "";
    return { nom, prenom, tel };
  });

  const dateAffichee = formaterDateFr(jour ? jour.date_tournage : "");

  const win = window.open("", "_blank");
  win.document.write(`
    <html><head><title>Bordereau d'émargement</title>
    <style>
      @page { size: landscape; margin: 12mm; }
      body{ font-family: Arial, sans-serif; font-size:11px; color:#111; }
      .entete{ text-align:center; margin-bottom:10px; }
      .entete .production{ font-weight:bold; font-size:14px; }
      .entete .titre{ font-weight:bold; font-size:16px; margin:4px 0; }
      .entete .ligne{ font-size:11px; }
      .bordereau-titre{ text-align:center; font-weight:bold; font-size:13px; margin:12px 0; }
      table{ width:100%; border-collapse:collapse; }
      th, td{ border:1px solid #333; padding:4px 6px; text-align:center; }
      th{ background:#eee; font-size:10px; }
      td.nom, td.prenom{ text-align:left; }
    </style>
    </head><body>
      <div class="entete">
        <div class="production">${esc(film?.nom_production || "")}</div>
        <div class="titre">${esc(film?.nom || "")}</div>
        <div class="ligne">Réalisé par</div>
        <div class="ligne"><strong>${esc(film?.realisateur || "")}</strong></div>
        <div class="ligne">${esc(film?.adresse_production || "")}${film?.telephone_production ? " — tél : " + esc(film.telephone_production) : ""}</div>
        <div class="ligne">Directeur de production</div>
        <div class="ligne"><strong>${esc(film?.directeur_production || "")}</strong></div>
      </div>
      <div class="bordereau-titre">Bordereau d'émargement du ${esc(dateAffichee)}${jour ? " (" + esc(jour.jour_tournage) + ")" : ""}</div>
      <table>
        <thead>
          <tr>
            <th>N.</th><th>NOM</th><th>PRENOM</th><th>TELEPHONE</th>
            <th>HEURE<br>D'ARRIVÉE</th><th>SIGNATURE</th><th>HEURE DE PAUSE</th><th>HEURE DE<br>FIN DE PAUSE</th><th>HEURE DE<br>DEPART</th><th>SIGNATURE</th><th>CACHET<br>BRUT</th><th>INDEMNITES</th>
          </tr>
        </thead>
        <tbody>
          ${lignes.map((l, i) => `
            <tr>
              <td>${i + 1}</td>
              <td class="nom">${esc(l.nom)}</td>
              <td class="prenom">${esc(l.prenom)}</td>
              <td>${esc(l.tel)}</td>
              <td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </body></html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
});

// ==========================================================
// CONTRATS (lettre d'engagement d'acteur de complément)
// ==========================================================
async function onContratJourChange(jourId) {
  state.currentContratJourId = jourId || null;
  const select = document.getElementById("contrat-personne-select");
  const panel = document.getElementById("contrat-details-panel");
  document.getElementById("contrat-status").textContent = "";
  if (!jourId) { select.innerHTML = `<option value="">— Choisir une personne du jour —</option>`; panel.style.display = "none"; return; }

  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  state.contratRolesJour = roles || [];
  select.innerHTML = `<option value="">— Choisir une personne du jour —</option>` +
    state.contratRolesJour.map((r) => {
      let label = r.nom_personnage || "Rôle";
      if (r.personne_id) {
        const p = state.personnes.find((x) => x.id === r.personne_id);
        if (p) label = `${p.prenom} ${p.nom}`;
      }
      return `<option value="${r.id}">${esc(label)}</option>`;
    }).join("");
  panel.style.display = "block";
  const nbAvecPersonne = state.contratRolesJour.filter((r) => r.personne_id).length;
  document.getElementById("contrat-status").textContent = `${nbAvecPersonne} personne(s) du jour reliée(s) à une fiche complète, sur ${state.contratRolesJour.length} rôle(s) au total.`;
}
document.getElementById("contrat-jour-select").addEventListener("change", (e) => onContratJourChange(e.target.value));

function joursSemaineMoisFr(dateStr) {
  return formaterDateFr(dateStr);
}

function genererContratBodyHtml(p, film, dateAffichee, lieuTournage, montantBrut, villeSignature) {
  return `
      <h1>${esc(film?.nom_production || "")}</h1>
      <div class="entete">
        FILM : "${esc(film?.nom || "")}" de ${esc(film?.realisateur || "")}${film?.numero_objet ? " (N° objet : " + esc(film.numero_objet) + ")" : ""}<br>
        ${esc(film?.adresse_production || "")} — ${esc(film?.forme_juridique || "")} au capital de ${esc(film?.capital_social || "")}${film?.rcs ? " – " + esc(film.rcs) : ""}${film?.siret ? " – SIRET " + esc(film.siret) : ""}${film?.code_ape ? " – code APE " + esc(film.code_ape) : ""}
      </div>
      <div class="titre-contrat">LETTRE D'ENGAGEMENT D'ACTEUR DE COMPLÉMENT – CDDU (Art L1242 du code du travail) - CCNPC titre 3 sous-titre 2</div>
      <p style="text-align:center;">RÈGLEMENT UNIQUEMENT PAR VIREMENT — MERCI DE JOINDRE UN RIB À VOTRE NOM</p>

      <table class="infos">
        <tr><td class="label" colspan="2">Le Salarié – L'Acteur de complément</td></tr>
        <tr><td><span class="label">NOM :</span> ${esc(p.nom)}</td><td><span class="label">PRENOM :</span> ${esc(p.prenom)}</td></tr>
        <tr><td colspan="2"><span class="label">Nom de jeune fille :</span> ${esc(p.nom_jeune_fille) || "-"}</td></tr>
        <tr><td colspan="2"><span class="label">Adresse fiscale :</span> ${esc(p.adresse)}</td></tr>
        <tr><td><span class="label">Portable :</span> ${esc(p.telephone)}</td><td><span class="label">Mail :</span> ${esc(p.email)}</td></tr>
        <tr><td><span class="label">Date de naissance :</span> ${esc(p.date_naissance)}</td><td><span class="label">Lieu de naissance :</span> ${esc(p.lieu_naissance)}</td></tr>
        <tr><td><span class="label">Nationalité :</span> ${esc(p.nationalite)}</td><td></td></tr>
        <tr><td colspan="2"><span class="label">N° Sécurité Sociale :</span> ${esc(p.num_secu_sociale)}</td></tr>
        <tr><td><span class="label">Situation de famille :</span> ${esc(p.situation_familiale)}</td><td><span class="label">Nb enfants à charge :</span> ${esc(p.nb_enfants_charge)}</td></tr>
        <tr><td colspan="2"><span class="label">Centre de Sécurité Sociale :</span> ${esc(p.centre_secu_sociale)}</td></tr>
        <tr><td colspan="2"><span class="label">Personne à prévenir en cas d'accident :</span> ${esc(p.personne_a_prevenir)}</td></tr>
      </table>

      <p>Le présent contrat prend effet le <strong>${esc(dateAffichee)}</strong> pour une durée de 1 journée de tournage.<br>
      Montant brut par cachet : <strong>${esc(montantBrut)} €</strong> — Lieu de Tournage : <strong>${esc(lieuTournage)}</strong></p>

      <p>Suite à nos entretiens, nous vous confirmons que nous vous engageons aux conditions ci-après exposées en qualité d'ACTEUR DE COMPLÉMENT en vue de la réalisation de l'ŒUVRE, produite notamment par ${esc(film?.nom_production || "")} (ci-après le « PRODUCTEUR »), qui sera exploitée en tout ou partie par tous moyens de diffusion connus ou à connaître, notamment par exploitation télévisuelle, gratuite, payante, par exploitation dématérialisée sur tous supports de réception « en ligne », par tous services de communication électronique et de média audiovisuels à la demande, par VOD, NVOD, FVD, EST, SVOD, Catch up TV, etc., par vidéogrammes, disques, par exploitation cinématographique, etc.</p>

      <p><strong>EFFET – DURÉE</strong><br>
      Il ne nous sera en aucun cas fait obligation de proroger le présent engagement après son expiration, même si le tournage des séquences vous concernant n'est pas terminé. La fin de la période d'engagement prévue aux présentes, prorogée éventuellement de la durée de dépassement, en constitue le terme. Il n'y aura lieu à aucun préavis.</p>

      <p><strong>CESSION DE DROITS</strong><br>
      Vous acceptez d'être photographié(e) et de participer aux prises de vues de l'ŒUVRE. Vous confirmez être irrévocablement d'accord pour que la ou les société(s), notamment le PRODUCTEUR, qui produisent, distribuent, exploitent l'ŒUVRE, conservent tous les droits quels qu'ils soient, concernant la photographie et l'image en négatif ou positif, vous représentant ; pour que la ou les société(s) puissent utiliser et réutiliser ces photographies ou images à leur gré, pour des films et leur exploitation par tout autre moyen connu ou inconnu à ce jour, accompagné ou non du son enregistré, postsynchronisé ou doublé d'un commentaire ou d'un dialogue, ainsi que pour la promotion de ces programmes, et ce pendant la durée légale de protection de droit d'auteur et dans le monde entier.<br>
      Compte tenu du rôle pour lequel il a été engagé, de la courte durée et du caractère interchangeable et accessoire de son intervention, vous reconnaissez que votre prestation ne peut donner lieu ni à la reconnaissance d'un droit dit voisin du droit d'auteur, au sens des articles L. 212-1 et suivants du Code de la propriété intellectuelle, ni au versement d'une rémunération complémentaire à ce titre.</p>

      <p><strong>CONFIDENTIALITÉ</strong><br>
      Vous vous interdisez toute communication quelle qu'elle soit, concernant l'Œuvre, auprès de tout tiers, notamment presse, radio et télévision ou réseaux sociaux, avant la première exploitation commerciale de l'Œuvre, sans l'accord préalable du Producteur.</p>

      <p><strong>RÉMUNÉRATION</strong><br>
      ${esc(film?.nom_production || "Le Producteur")} met en place la dématérialisation de vos bulletins de paie, AEM. Par la présente, vous acceptez d'adhérer à ce service.</p>

      <p>Fait à ${esc(villeSignature)}, en 2 exemplaires originaux, le ${esc(dateAffichee)}</p>

      <div class="signature-zone">
        <p>L'ACTEUR DE COMPLÉMENT<br>
        précédée de la mention « Lu et approuvé, bon pour accord »</p>
        <br><br>
        <p>LE DIRECTEUR DE PRODUCTION<br>${esc(film?.directeur_production || "")}</p>
      </div>

      <div class="page-break"></div>
      <p style="text-align:center; font-weight:bold;">CONDITIONS GÉNÉRALES DU CONTRAT</p>
      <p><strong>Art. 1 :</strong> Le présent contrat n'est en aucun cas renouvelable par tacite reconduction. Il prendra fin au terme convenu, de plein droit, sans préavis ni indemnité. Une déclaration unique d'embauche sera effectuée en temps utiles auprès de l'URSSAF compétente, sur laquelle le Salarié pourra exercer son droit d'accès et de rectification que lui confère la Loi du 6 janvier 1978.</p>
      <p><strong>Art. 2 :</strong> Le Salarié s'engage à respecter les accords collectifs et la réglementation en vigueur au sein de la Société, notamment le règlement intérieur et les consignes de sécurité mentionnées sur le lieu de travail. Le Salarié est tenu de se conformer strictement aux instructions de la Société ou de ses représentants en ce qui concerne le lieu, l'horaire, le programme et les conditions de travail. Toute absence sera sanctionnée par le non versement du salaire. Toute absence/interruption injustifiée, ou retard significatif pourra être constitutif d'une faute grave, pouvant engendrer la rupture anticipée du présent contrat au regard de l'article L.1243-1 du code du travail.</p>
      <p><strong>Art. 3 :</strong> Le Salarié s'engage à ne pas utiliser sa collaboration avec la Société à des fins de publicité personnelle ou commerciale sans autorisation préalable, et à respecter l'obligation de discrétion et de confidentialité qui s'y attache, y compris après la cessation du contrat.</p>
      <p><strong>Art. 4 :</strong> Le présent contrat est conclu sous réserve que le Salarié soit en possession des autorisations professionnelles nécessaires, d'une carte de contrôle médical à jour, et soit en règle vis-à-vis des différents organismes sociaux.</p>
      <p><strong>Art. 9 :</strong> Le Salarié autorise la Société à fixer, reproduire, représenter, éditer sa prestation, et ce sur tous supports et par tous modes d'exploitation connus ou inconnus à ce jour, en toutes versions, langues, intégralement ou en extraits. Le salaire versé couvre la cession de ses droits sur sa prestation pour toutes les utilisations exposées, sans réserve.</p>
      <p><strong>Art. 12 :</strong> Traitement des données personnelles du Salarié (Règlement Général sur le traitement des données personnelles n°2016/679). Les données personnelles du Salarié sont conservées pour une durée de 5 ans après la date de rupture du présent contrat. Le Salarié bénéficie d'un droit d'accès, de rectification, d'effacement, à la limitation du traitement et à la portabilité de ses données.</p>
      <p><strong>Art. 13 :</strong> Le présent contrat est soumis à la loi française. Toutes contestations relatives à l'exécution et l'interprétation du présent contrat devront être portées devant les tribunaux compétents.</p>
  `;
}

function ouvrirImpressionContrats(titre, corpsHtml) {
  const exemplaire = (label) => `
    <div class="exemplaire-tag">EXEMPLAIRE — ${esc(label)}</div>
    ${corpsHtml}
  `;
  const corpsAvecDeuxExemplaires = `${exemplaire("PRODUCTION")}<div class="contrat-suivant">${exemplaire("SALARIÉ (à conserver)")}</div>`;

  const win = window.open("", "_blank");
  win.document.write(`
    <html><head><title>${esc(titre)}</title>
    <style>
      @page { margin: 15mm; }
      body{ font-family: Arial, sans-serif; font-size:10.5px; color:#111; line-height:1.35; }
      h1{ font-size:12px; text-align:center; margin:2px 0; }
      .entete{ font-size:9px; text-align:center; margin-bottom:8px; }
      .titre-contrat{ text-align:center; font-weight:bold; font-size:11px; margin:10px 0; }
      .exemplaire-tag{ text-align:right; font-size:9px; font-weight:bold; color:#666; border-bottom:1px solid #999; padding-bottom:3px; margin-bottom:6px; }
      table.infos{ width:100%; border-collapse:collapse; margin-bottom:8px; }
      table.infos td{ padding:2px 4px; vertical-align:top; }
      .label{ font-weight:bold; }
      .page-break{ page-break-before: always; }
      .contrat-suivant{ page-break-before: always; }
      p{ text-align:justify; margin:6px 0; }
      .signature-zone{ margin-top:20px; }
    </style>
    </head><body>${corpsAvecDeuxExemplaires}</body></html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 300);
}

document.getElementById("btn-contrat-print").addEventListener("click", () => {
  const roleId = document.getElementById("contrat-personne-select").value;
  if (!roleId) { alert("Choisis une personne."); return; }
  const role = (state.contratRolesJour || []).find((r) => r.id === roleId);
  if (!role || !role.personne_id) { alert("Cette ligne n'est pas reliée à une fiche personne complète (nécessaire pour générer le contrat). Assigne une personne de la base dans le Dépouillement."); return; }
  const p = state.personnes.find((x) => x.id === role.personne_id);
  if (!p) { alert("Personne introuvable."); return; }
  const film = state.films.find((f) => f.id === state.currentFilmId);
  const jour = state.jours.find((j) => j.id === state.currentContratJourId);

  const lieuTournage = document.getElementById("c-lieu-tournage").value;
  const montantBrut = document.getElementById("c-montant-brut").value;
  const villeSignature = document.getElementById("c-ville-signature").value || lieuTournage;
  const dateAffichee = joursSemaineMoisFr(jour ? jour.date_tournage : "");

  const corps = genererContratBodyHtml(p, film, dateAffichee, lieuTournage, montantBrut, villeSignature);
  ouvrirImpressionContrats(`Lettre d'engagement - ${p.prenom} ${p.nom}`, corps);
});

document.getElementById("btn-contrats-tous").addEventListener("click", () => {
  const film = state.films.find((f) => f.id === state.currentFilmId);
  const jour = state.jours.find((j) => j.id === state.currentContratJourId);
  if (!jour) { alert("Choisis d'abord un jour de tournage."); return; }

  const lieuTournage = document.getElementById("c-lieu-tournage").value;
  const montantBrut = document.getElementById("c-montant-brut").value;
  const villeSignature = document.getElementById("c-ville-signature").value || lieuTournage;
  const dateAffichee = joursSemaineMoisFr(jour.date_tournage);

  const rolesAvecPersonne = (state.contratRolesJour || []).filter((r) => r.personne_id);
  if (!rolesAvecPersonne.length) { alert("Aucune personne du jour n'est reliée à une fiche complète. Assigne des personnes de la base dans le Dépouillement."); return; }

  state.contratsPretsAImprimer = rolesAvecPersonne.map((role) => {
    const p = state.personnes.find((x) => x.id === role.personne_id);
    return p ? { p, corps: genererContratBodyHtml(p, film, dateAffichee, lieuTournage, montantBrut, villeSignature) } : null;
  }).filter(Boolean);

  const container = document.getElementById("contrat-status");
  container.innerHTML = `
    <div style="margin-top:10px; margin-bottom:6px; color:var(--text);">${state.contratsPretsAImprimer.length} contrat(s) prêt(s) :</div>
    <button type="button" class="btn" id="btn-imprimer-tous-contrats" style="margin-bottom:10px;">Imprimer tous les contrats du jour (un par un)</button>
    <div class="doc-list">
      ${state.contratsPretsAImprimer.map((c, i) => `
        <div class="doc-item">
          <span style="flex:1;">${esc(c.p.prenom)} ${esc(c.p.nom)}</span>
          <button type="button" class="btn secondary" onclick="imprimerContratIndex(${i})">Imprimer</button>
        </div>
      `).join("")}
    </div>
  `;
  document.getElementById("btn-imprimer-tous-contrats").addEventListener("click", () => {
    state.contratsPretsAImprimer.forEach((c, i) => imprimerContratIndex(i));
  });
});

function imprimerContratIndex(i) {
  const c = (state.contratsPretsAImprimer || [])[i];
  if (!c) return;
  ouvrirImpressionContrats(`Lettre d'engagement - ${c.p.prenom} ${c.p.nom}`, c.corps);
}

// ==========================================================
// PRÉ-PAYE (type "Hot Cost" : récap présences/rémunérations par jour, groupé par type de rôle)
// ==========================================================
async function onPrepayeJourChange(jourId) {
  state.currentPrepayeJourId = jourId || null;
  const container = document.getElementById("prepaye-content");
  const status = document.getElementById("prepaye-status");
  if (!jourId) { container.innerHTML = `<div class="empty-state">Choisis un jour de tournage.</div>`; status.textContent = ""; return; }
  await renderPrepaye(jourId);
}

async function renderPrepaye(jourId) {
  const container = document.getElementById("prepaye-content");
  const status = document.getElementById("prepaye-status");
  const jour = state.jours.find((j) => j.id === jourId);
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];
  if (!list.length) { container.innerHTML = `<div class="empty-state">Aucun rôle casté pour ce jour.</div>`; status.textContent = ""; return; }

  const groupes = {};
  list.forEach((r) => {
    const cle = r.type_role || "autre";
    if (!groupes[cle]) groupes[cle] = [];
    groupes[cle].push(r);
  });

  const roleLabels = Object.fromEntries(ROLE_TYPES.map((r) => [r.value, r.label]));

  function ligneHtml(r) {
    let nom = "", prenom = "", ville = "";
    if (r.personne_id) {
      const p = state.personnes.find((x) => x.id === r.personne_id);
      if (p) { nom = p.nom; prenom = p.prenom; ville = p.adresse || ""; }
    }
    if (!nom && !prenom) prenom = r.nom_personnage || "";
    return `
      <tr id="prepaye-row-${r.id}">
        <td><input type="text" class="prepaye-input" data-id="${r.id}" data-field="code_salarie" value="${esc(r.code_salarie)}" style="width:70px;"></td>
        <td>${esc(nom)}</td>
        <td>${esc(prenom)}</td>
        <td>${esc(r.nom_personnage)}</td>
        <td>${esc(ville)}</td>
        <td><input type="number" class="prepaye-input" data-id="${r.id}" data-field="cachet_brut" value="${r.cachet_brut ?? ""}" style="width:70px;"></td>
        <td><input type="time" class="prepaye-input" data-id="${r.id}" data-field="heure_debut" value="${r.heure_debut ? r.heure_debut.slice(0,5) : ""}"></td>
        <td><input type="time" class="prepaye-input" data-id="${r.id}" data-field="heure_fin" value="${r.heure_fin ? r.heure_fin.slice(0,5) : ""}"></td>
        <td><input type="number" step="0.01" class="prepaye-input" data-id="${r.id}" data-field="abattement" value="${r.abattement ?? ""}" style="width:60px;"></td>
      </tr>
    `;
  }

  let totalBrut = 0;
  list.forEach((r) => { totalBrut += Number(r.cachet_brut) || 0; });

  container.innerHTML = `
    <table class="role-table">
      <thead>
        <tr>
          <th>Code salarié</th><th>Nom</th><th>Prénom</th><th>Rôle</th><th>Ville de résidence</th>
          <th>Cachet (€)</th><th>Heure début</th><th>Heure fin</th><th>Abattement</th>
        </tr>
      </thead>
      <tbody>
        ${Object.entries(groupes).map(([type, lignes]) => `
          <tr><td colspan="9" style="background:var(--surface-2); font-weight:700; color:var(--accent);">${esc(roleLabels[type] || type)}</td></tr>
          ${lignes.map(ligneHtml).join("")}
        `).join("")}
        <tr><td colspan="5" style="text-align:right; font-weight:700;">TOTAL TOUS POSTES</td><td style="font-weight:700;">${totalBrut.toFixed(2)} €</td><td colspan="3"></td></tr>
      </tbody>
    </table>
  `;
  status.textContent = `${list.length} personne(s) — ${jour ? jour.jour_tournage : ""}`;

  document.querySelectorAll(".prepaye-input").forEach((input) => {
    input.addEventListener("blur", async () => {
      const champ = input.dataset.field;
      const val = input.value === "" ? null : input.value;
      await sb.from("depouillement_roles").update({ [champ]: val }).eq("id", input.dataset.id);
      if (champ === "cachet_brut") renderPrepaye(jourId); // recalcule le total
    });
  });
}

document.getElementById("btn-prepaye-export").addEventListener("click", async () => {
  const jourId = state.currentPrepayeJourId;
  if (!jourId) { alert("Choisis d'abord un jour de tournage."); return; }
  const jour = state.jours.find((j) => j.id === jourId);
  const film = state.films.find((f) => f.id === state.currentFilmId);
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];
  const roleLabels = Object.fromEntries(ROLE_TYPES.map((r) => [r.value, r.label]));

  const lignesExport = [
    [film ? film.nom : "", "", "", "", "", "", "", "", ""],
    ["TABLEAU RECAPITULATIF DES INFORMATIONS ET PRESENCES DES ACTEURS DE COMPLEMENT", "", "", "", "", "", "", "", ""],
    [jour ? jour.jour_tournage : "", jour ? jour.date_tournage : "", "", "", "", "", "", "", ""],
    ["Code salarié", "Nom", "Prénom", "Rôle", "Ville de résidence", "Cachet", "Heure début", "Heure fin", "Abattement"],
  ];

  const groupes = {};
  list.forEach((r) => {
    const cle = r.type_role || "autre";
    if (!groupes[cle]) groupes[cle] = [];
    groupes[cle].push(r);
  });

  Object.entries(groupes).forEach(([type, lignes]) => {
    lignesExport.push([roleLabels[type] || type, "", "", "", "", "", "", "", ""]);
    lignes.forEach((r) => {
      let nom = "", prenom = "", ville = "";
      if (r.personne_id) {
        const p = state.personnes.find((x) => x.id === r.personne_id);
        if (p) { nom = p.nom; prenom = p.prenom; ville = p.adresse || ""; }
      }
      if (!nom && !prenom) prenom = r.nom_personnage || "";
      lignesExport.push([
        r.code_salarie || "", nom, prenom, r.nom_personnage || "", ville,
        r.cachet_brut || "", r.heure_debut || "", r.heure_fin || "", r.abattement || "",
      ]);
    });
  });

  const totalBrut = list.reduce((acc, r) => acc + (Number(r.cachet_brut) || 0), 0);
  lignesExport.push(["TOTAL TOUS POSTES", "", "", "", "", totalBrut, "", "", ""]);

  const ws = XLSX.utils.aoa_to_sheet(lignesExport);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Pré-paye");
  XLSX.writeFile(wb, `Pre-paye_${jour ? jour.jour_tournage : "jour"}.xlsx`);
});

// ==========================================================
// RÉCAP ADMIN (infos contrat + salaire + RIB, pour la paye)
// ==========================================================
const COLONNES_RECAP_ADMIN = [
  "Nom", "Prénom", "Nom de jeune fille", "Date de naissance", "Lieu de naissance", "Nationalité",
  "Adresse fiscale", "Téléphone", "Email", "N° Sécurité Sociale", "Situation familiale", "Nb enfants à charge",
  "Centre Sécurité Sociale", "Personne à prévenir", "Rôle", "Cachet brut (€)", "IBAN", "BIC", "Titulaire du compte",
];

async function getLignesRecapAdmin(jourId) {
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];
  return list.map((r) => {
    const p = r.personne_id ? state.personnes.find((x) => x.id === r.personne_id) : null;
    return {
      role: r,
      personne: p,
      ligne: [
        p ? p.nom : "", p ? p.prenom : (r.nom_personnage || ""), p ? p.nom_jeune_fille : "",
        p ? p.date_naissance : "", p ? p.lieu_naissance : "", p ? p.nationalite : "",
        p ? p.adresse : "", p ? p.telephone : "", p ? p.email : "",
        p ? p.num_secu_sociale : "", p ? p.situation_familiale : "", p ? p.nb_enfants_charge : "",
        p ? p.centre_secu_sociale : "", p ? p.personne_a_prevenir : "",
        r.nom_personnage || "", r.cachet_brut || "",
        p ? p.iban : "", p ? p.bic : "", p ? p.titulaire_rib : "",
      ],
    };
  });
}

async function onRecapAdminJourChange(jourId) {
  state.currentRecapAdminJourId = jourId || null;
  const container = document.getElementById("recap-admin-content");
  const status = document.getElementById("recap-admin-status");
  if (!jourId) { container.innerHTML = `<div class="empty-state">Choisis un jour de tournage.</div>`; status.textContent = ""; return; }
  await renderRecapAdmin(jourId);
}

async function renderRecapAdmin(jourId) {
  const container = document.getElementById("recap-admin-content");
  const status = document.getElementById("recap-admin-status");
  const jour = state.jours.find((j) => j.id === jourId);
  const lignes = await getLignesRecapAdmin(jourId);
  if (!lignes.length) { container.innerHTML = `<div class="empty-state">Aucune personne castée pour ce jour.</div>`; status.textContent = ""; return; }

  const manquantes = lignes.filter((l) => !l.personne || !l.personne.iban).length;
  status.textContent = `${lignes.length} personne(s) — ${jour ? jour.jour_tournage : ""}. ${manquantes ? manquantes + " sans IBAN renseigné (à compléter dans leur fiche)." : "Tous les RIB sont renseignés."}`;

  container.innerHTML = `
    <table class="role-table">
      <thead><tr>${COLONNES_RECAP_ADMIN.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
      <tbody>
        ${lignes.map((l) => `<tr>${l.ligne.map((v, i) => `<td style="${i === 16 && !v ? "color:var(--red);" : ""}">${esc(v) || (i === 16 ? "manquant" : "")}</td>`).join("")}</tr>`).join("")}
      </tbody>
    </table>
  `;
}

document.getElementById("btn-recap-admin-export").addEventListener("click", async () => {
  const jourId = state.currentRecapAdminJourId;
  if (!jourId) { alert("Choisis d'abord un jour de tournage."); return; }
  const jour = state.jours.find((j) => j.id === jourId);
  const lignes = await getLignesRecapAdmin(jourId);
  if (!lignes.length) { alert("Aucune personne pour ce jour."); return; }

  const aoa = [COLONNES_RECAP_ADMIN, ...lignes.map((l) => l.ligne)];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Récap Admin");
  XLSX.writeFile(wb, `Recap_Admin_Paye_${jour ? jour.jour_tournage : "jour"}.xlsx`);
});

async function renderPresenceJour(jourId) {
  const container = document.getElementById("presence-content");
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];
  if (!list.length) { container.innerHTML = `<div class="empty-state">Aucun figurant casté pour ce jour (va dans "Dépouillement" pour en ajouter).</div>`; document.getElementById("presence-count").textContent = ""; return; }

  const enrichis = list.map((r) => {
    let nom = "", prenom = "", tel = "", photo = r.photo_url_snapshot;
    if (r.personne_id) {
      const p = state.personnes.find((x) => x.id === r.personne_id);
      if (p) { nom = p.nom; prenom = p.prenom; tel = p.telephone || ""; photo = photo || p.photo_url; }
    }
    if (!nom && !prenom) prenom = r.nom_personnage || "";
    return { ...r, nom, prenom, tel, photo };
  });

  const nbPresents = enrichis.filter((r) => r.present).length;
  document.getElementById("presence-count").textContent = `${nbPresents} / ${enrichis.length} marqué(s) présent(e)`;

  container.innerHTML = enrichis.map((r) => `
    <div class="person-card" id="presence-card-${r.id}" style="${r.present ? "outline:2px solid var(--green);" : ""}">
      <div class="photo" style="${r.photo ? `background-image:url('${esc(r.photo)}')` : ""}">${r.photo ? "" : ""}</div>
      <div class="info">
        <div class="name">${esc(prenomNomAffiche(r))}</div>
        <div class="meta">${esc(r.nom_personnage || "")}</div>
        <div class="meta">${r.tel ? "Tél : " + esc(r.tel) : ""}</div>
        <label style="display:flex; align-items:center; gap:6px; margin-top:8px; font-size:13px;">
          <input type="checkbox" class="presence-checkbox" data-id="${r.id}" ${r.present ? "checked" : ""}>
          Présent(e)
        </label>
      </div>
    </div>
  `).join("");

  document.querySelectorAll(".presence-checkbox").forEach((cb) => {
    cb.addEventListener("change", async () => {
      await sb.from("depouillement_roles").update({ present: cb.checked }).eq("id", cb.dataset.id);
      const card = document.getElementById("presence-card-" + cb.dataset.id);
      card.style.outline = cb.checked ? "2px solid var(--green)" : "";
      const total = document.querySelectorAll(".presence-checkbox").length;
      const presents = document.querySelectorAll(".presence-checkbox:checked").length;
      document.getElementById("presence-count").textContent = `${presents} / ${total} marqué(s) présent(e)`;
    });
  });
}

function prenomNomAffiche(r) {
  return `${r.prenom} ${r.nom}`.trim();
}

document.getElementById("btn-presence-print").addEventListener("click", () => {
  const jour = state.jours.find((j) => j.id === state.currentPresenceJourId);
  const win = window.open("", "_blank");
  const cartes = document.getElementById("presence-content").innerHTML;
  win.document.write(`
    <html><head><title>Présence figurants - ${esc(jour ? jour.jour_tournage : "")}</title>
    <style>
      body{ font-family: Arial, sans-serif; padding:20px; }
      h1{ font-size:20px; }
      .grid{ display:flex; flex-wrap:wrap; gap:14px; }
      .card{ width:140px; border:1px solid #ccc; border-radius:8px; padding:8px; text-align:center; }
      .card img, .card .ph{ width:100%; height:120px; object-fit:contain; background:#f2f2f2; border-radius:6px; }
      .name{ font-weight:bold; margin-top:6px; }
      .meta{ font-size:12px; color:#555; }
    </style>
    </head><body>
      <h1>Présence figurants — ${esc(jour ? jour.jour_tournage : "")}</h1>
      <div class="grid">
        ${document.querySelectorAll("#presence-content .person-card").length
          ? Array.from(document.querySelectorAll("#presence-content .person-card")).map((card) => {
              const name = card.querySelector(".name")?.textContent || "";
              const metas = Array.from(card.querySelectorAll(".meta")).map((m) => m.textContent).filter(Boolean);
              const bg = card.querySelector(".photo")?.style.backgroundImage || "";
              const urlMatch = bg.match(/url\(['"]?(.*?)['"]?\)/);
              const imgUrl = urlMatch ? urlMatch[1] : "";
              const checked = card.querySelector(".presence-checkbox")?.checked;
              return `<div class="card">${imgUrl ? `<img src="${imgUrl}">` : `<div class="ph"></div>`}<div class="name">${name}</div>${metas.map((m) => `<div class="meta">${m}</div>`).join("")}<div class="meta">${checked ? "☑ Présent(e)" : "☐ Présent(e)"}</div></div>`;
            }).join("")
          : ""}
      </div>
    </body></html>
  `);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 400);
});

document.getElementById("btn-presence-email").addEventListener("click", () => {
  const jour = state.jours.find((j) => j.id === state.currentPresenceJourId);
  if (!jour) { alert("Choisis d'abord un jour."); return; }
  const cards = Array.from(document.querySelectorAll("#presence-content .person-card"));
  const lignes = cards.map((card) => {
    const name = card.querySelector(".name")?.textContent || "";
    const metas = Array.from(card.querySelectorAll(".meta")).map((m) => m.textContent).filter(Boolean).join(" — ");
    return `${name}${metas ? " — " + metas : ""}`;
  });
  const body = `Liste des figurants — ${jour.jour_tournage}\n\n` + lignes.join("\n");
  window.location.href = `mailto:?subject=${encodeURIComponent("Figurants - " + jour.jour_tournage)}&body=${encodeURIComponent(body)}`;
});

document.getElementById("btn-presence-whatsapp").addEventListener("click", () => {
  const jour = state.jours.find((j) => j.id === state.currentPresenceJourId);
  if (!jour) { alert("Choisis d'abord un jour."); return; }
  const cards = Array.from(document.querySelectorAll("#presence-content .person-card"));
  const lignes = cards.map((card) => {
    const name = card.querySelector(".name")?.textContent || "";
    const metas = Array.from(card.querySelectorAll(".meta")).map((m) => m.textContent).filter(Boolean).join(" — ");
    return `${name}${metas ? " — " + metas : ""}`;
  });
  const text = `Liste des figurants — ${jour.jour_tournage}\n\n` + lignes.join("\n");
  window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, "_blank");
});

async function renderListeJour(jourId) {
  const container = document.getElementById("liste-jour-content");
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const list = roles || [];
  if (!list.length) { container.innerHTML = `<div class="empty-state">Aucune personne castée pour ce jour pour l'instant (va dans "Dépouillement" pour en ajouter).</div>`; return; }

  container.innerHTML = `
    <table class="hmc-table">
      <thead><tr><th>Nom</th><th>Prénom</th><th>Tél</th><th>Mail</th><th>Rôle</th><th>Notes</th></tr></thead>
      <tbody id="liste-jour-tbody">
        ${list.map((r) => {
          let nom = "", prenom = "", tel = "", mail = "";
          if (r.personne_id) {
            const p = state.personnes.find((x) => x.id === r.personne_id);
            if (p) { nom = p.nom; prenom = p.prenom; tel = p.telephone || ""; mail = p.email || ""; }
          }
          if (!nom && !prenom) prenom = r.nom_personnage || "";
          return `
          <tr id="liste-row-${r.id}">
            <td>${esc(nom)}</td>
            <td>${esc(prenom)}</td>
            <td>${esc(tel)}</td>
            <td>${esc(mail)}</td>
            <td>${esc(r.nom_personnage)}</td>
            <td><input type="text" class="liste-note-input" data-id="${r.id}" value="${esc(r.commentaire)}" placeholder="note libre..." style="width:100%; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:6px; padding:5px 8px; font-size:13px;"></td>
          </tr>
        `;
        }).join("")}
      </tbody>
    </table>
  `;
  document.querySelectorAll(".liste-note-input").forEach((input) => {
    input.addEventListener("blur", async () => {
      await sb.from("depouillement_roles").update({ commentaire: input.value }).eq("id", input.dataset.id);
    });
  });
}

// ==========================================================
// GÉNÉRATION DES SÉQUENCES DU JOUR (dialogues) POUR LES COMÉDIENS
// ==========================================================
document.getElementById("btn-generer-sequences-jour").addEventListener("click", generateSequencesJourPdf);

async function generateSequencesJourPdf() {
  const jourId = document.getElementById("liste-jour-select").value;
  const status = document.getElementById("sequences-jour-status");
  if (!jourId) { status.textContent = "Choisis d'abord un jour de tournage."; return; }

  const jour = state.jours.find((j) => j.id === jourId);
  if (!jour || !jour.sequences) { status.textContent = "Ce jour n'a pas de séquences renseignées."; return; }

  status.innerHTML = `<span class="spinner"></span> Recherche du scénario et des séquences du jour...`;
  try {
    // Récupérer le document scénario du film en cours
    const { data: scenarioDocs } = await sb.from("film_documents").select("*").eq("film_id", state.currentFilmId).eq("type_document", "scenario").order("created_at", { ascending: false }).limit(1);
    const scenarioDoc = (scenarioDocs || [])[0];
    if (!scenarioDoc || !scenarioDoc.contenu_extrait) { status.textContent = "Aucun scénario importé pour ce film (onglet Pièces à déposer)."; return; }

    // Extraire les numéros de séquence du jour (ex "12, 15, 18" ou "SEQ 12 — décor ; SEQ 15...")
    const numerosJour = (jour.sequences.match(/\d+/g) || []);
    if (!numerosJour.length) { status.textContent = "Impossible de détecter des numéros de séquence dans le champ 'Séquences' de ce jour."; return; }

    const sequencesTrouvees = scenarioDoc.contenu_extrait.filter((s) => numerosJour.includes(String(s.numero).match(/\d+/)?.[0]));
    if (!sequencesTrouvees.length) { status.textContent = "Aucune séquence correspondante trouvée dans le scénario importé."; return; }

    const pagesManquantes = sequencesTrouvees.filter((s) => !s.page_debut);
    if (pagesManquantes.length === sequencesTrouvees.length) {
      status.textContent = "Le scénario importé ne contient pas les numéros de page (réimporte-le, la détection de page a été ajoutée récemment).";
      return;
    }

    status.innerHTML = `<span class="spinner"></span> Extraction des pages du scénario en cours...`;

    // Construire la liste unique des pages à extraire (0-indexées pour pdf-lib)
    let pagesSet = new Set();
    sequencesTrouvees.forEach((s) => {
      const debut = s.page_debut || s.page_fin;
      const fin = s.page_fin || s.page_debut;
      if (debut && fin) {
        for (let p = Number(debut); p <= Number(fin); p++) pagesSet.add(p - 1);
      }
    });
    const pagesIndices = Array.from(pagesSet).sort((a, b) => a - b);

    // Charger le PDF original et en extraire uniquement ces pages
    const existingPdfBytes = await fetch(scenarioDoc.fichier_url).then((r) => r.arrayBuffer());
    const srcDoc = await PDFLib.PDFDocument.load(existingPdfBytes);
    const newDoc = await PDFLib.PDFDocument.create();
    const validIndices = pagesIndices.filter((i) => i >= 0 && i < srcDoc.getPageCount());
    const copiedPages = await newDoc.copyPages(srcDoc, validIndices);
    copiedPages.forEach((p) => newDoc.addPage(p));
    const newPdfBytes = await newDoc.save();

    const blob = new Blob([newPdfBytes], { type: "application/pdf" });
    const file = new File([blob], `Sequences_${jour.jour_tournage}.pdf`, { type: "application/pdf" });
    const url = await uploadToStorage(file, "sequences-jour");

    status.innerHTML = `Séquences du jour ${esc(jour.jour_tournage)} générées (${validIndices.length} page(s)) — <a href="${url}" target="_blank" style="color:var(--accent);">voir le PDF</a>`;

    // Proposer l'envoi
    const container = document.getElementById("liste-jour-content");
    const shareBar = document.createElement("div");
    shareBar.style.cssText = "margin-top:14px; display:flex; gap:10px; flex-wrap:wrap;";
    shareBar.innerHTML = `
      <button class="btn secondary" id="btn-seq-email">Envoyer par email</button>
      <button class="btn secondary" id="btn-seq-whatsapp">Envoyer par WhatsApp</button>
    `;
    container.prepend(shareBar);
    document.getElementById("btn-seq-email").addEventListener("click", () => {
      const subject = `Séquences du ${jour.jour_tournage} — à préparer`;
      const body = `Bonjour,\n\nVoici les séquences prévues pour le ${jour.jour_tournage} :\n${url}\n\nMerci de préparer vos dialogues avant le tournage.`;
      window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    });
    document.getElementById("btn-seq-whatsapp").addEventListener("click", () => {
      const text = `Séquences prévues pour le ${jour.jour_tournage} :\n${url}\n\nMerci de préparer vos dialogues avant le tournage.`;
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, "_blank");
    });
  } catch (err) {
    status.textContent = "Erreur : " + err.message;
  }
}

async function renderDepouillement(jourId) {
  const container = document.getElementById("depouillement-content");
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId).order("created_at");
  const jour = state.jours.find((j) => j.id === jourId);

  container.innerHTML = `
    <div style="margin-bottom:14px; color:var(--text-muted); font-size:13px;">
      ${jour && jour.sequences ? "Séquences du jour : " + esc(jour.sequences) : ""}
    </div>
    ${ROLE_TYPES.map((rt) => renderRoleSection(rt, (roles || []).filter((r) => r.type_role === rt.value))).join("")}
  `;
}

function renderRoleSection(roleType, roles) {
  return `
    <div class="role-section">
      <h3>${roleType.label} (${roles.length})</h3>
      <table class="role-table">
        <thead><tr><th></th><th>Nom du personnage</th><th>Séquence</th><th>Personne castée</th><th>Âge</th><th>Taille</th><th></th></tr></thead>
        <tbody>
          ${roles.map((r) => `
            <tr>
              <td>${r.photo_url_snapshot ? `<img class="thumb" src="${esc(r.photo_url_snapshot)}">` : `<div class="thumb"></div>`}</td>
              <td>${esc(r.nom_personnage)}</td>
              <td>${esc(r.sequence)}</td>
              <td>${r.personne_id ? esc(personneNom(r.personne_id)) : "<em>non assigné</em>"}</td>
              <td>${r.age_snapshot ?? ""}</td>
              <td>${r.taille_snapshot ? r.taille_snapshot + " cm" : ""}</td>
              <td><button class="btn-icon" onclick="deleteRole('${r.id}')">Supprimer</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      <button class="btn secondary" style="margin-top:8px;" onclick="openRoleModal('${roleType.value}')">+ Ajouter un ${roleType.label.toLowerCase()}</button>
    </div>
  `;
}
function personneNom(id) {
  const p = state.personnes.find((x) => x.id === id);
  return p ? `${p.prenom} ${p.nom}` : "";
}

function filtrerSelectPersonne(brut) {
  const sel = document.getElementById("r-personne-select");
  if (!sel) return;
  let premier = null;
  [...sel.options].forEach((o) => {
    if (!o.value) return;
    const p = state.personnes.find((x) => String(x.id) === o.value);
    const ok = !p || correspondNom(p, brut);
    o.hidden = !ok; o.disabled = !ok;
    if (ok && !premier) premier = o;
  });
  const cur = sel.selectedOptions[0];
  if (normDoublon(brut) && premier && (!cur || !cur.value || cur.disabled)) sel.value = premier.value;
}
async function openRoleModal(typeRole) {
  if (!state.personnes.length) await loadPersonnes();
  openModal(`
    <span class="close-x" onclick="closeModalAvecConfirmation()">×</span>
    <h2>Ajouter — ${ROLE_TYPES.find((r) => r.value === typeRole).label}</h2>
    <div class="field-row">
      <div class="field"><label>Nom du personnage</label><input type="text" id="r-nom-personnage" placeholder="ex Passant n°3"></div>
      <div class="field"><label>Séquence(s)</label><input type="text" id="r-sequence" placeholder="ex SEQ 42"></div>
    </div>
    <div class="field-row">
      <div class="field">
        <label>Personne (base de données)</label>
        <input type="search" id="r-personne-recherche" placeholder="🔍 Rechercher un nom…" autocomplete="off" style="margin-bottom:6px;" oninput="filtrerSelectPersonne(this.value)">
        <select id="r-personne-select">
          <option value="">— Aucune / à définir manuellement —</option>
          ${state.personnes.map((p) => `<option value="${p.id}">${esc(p.prenom)} ${esc(p.nom)}${p.taille_cm ? " (" + p.taille_cm + "cm)" : ""}</option>`).join("")}
        </select>
      </div>
    </div>
    <fieldset>
      <legend>Si personne hors base (saisie manuelle)</legend>
      <div class="field-row">
        <div class="field"><label>Nom / prénom</label><input type="text" id="r-manuel-nom"></div>
        <div class="field"><label>Âge</label><input type="number" id="r-manuel-age"></div>
        <div class="field"><label>Taille (cm)</label><input type="number" id="r-manuel-taille"></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Adresse</label><input type="text" id="r-manuel-adresse"></div>
        <div class="field"><label>Année de la photo</label><input type="number" id="r-manuel-annee"></div>
        <div class="field"><label>Photo</label><input type="file" id="r-manuel-photo" accept="image/*"></div>
      </div>
    </fieldset>
    <div style="display:flex; gap:10px; justify-content:flex-end; margin-top:10px;">
      <button class="btn secondary" onclick="closeModalAvecConfirmation()">Annuler</button>
      <button class="btn" id="btn-save-role">Enregistrer</button>
    </div>
  `);
  document.getElementById("btn-save-role").addEventListener("click", () => saveRole(typeRole));
}

async function saveRole(typeRole) {
  const nom_personnage = document.getElementById("r-nom-personnage").value;
  const sequence = document.getElementById("r-sequence").value;
  const personneId = document.getElementById("r-personne-select").value || null;

  const record = {
    jour_id: state.currentDepouillementJourId,
    type_role: typeRole,
    nom_personnage, sequence,
    personne_id: personneId,
  };

  if (personneId) {
    const p = state.personnes.find((x) => x.id === personneId);
    record.photo_url_snapshot = p.photo_url; record.age_snapshot = p.age;
    record.taille_snapshot = p.taille_cm; record.adresse_snapshot = p.adresse; record.annee_photo_snapshot = p.photo_annee;
  } else {
    record.age_snapshot = document.getElementById("r-manuel-age").value || null;
    record.taille_snapshot = document.getElementById("r-manuel-taille").value || null;
    record.adresse_snapshot = document.getElementById("r-manuel-adresse").value || null;
    record.annee_photo_snapshot = document.getElementById("r-manuel-annee").value || null;
    if (!nom_personnage) record.nom_personnage = document.getElementById("r-manuel-nom").value;
    const photoFile = document.getElementById("r-manuel-photo").files[0];
    if (photoFile) record.photo_url_snapshot = await uploadToStorage(photoFile, "depouillement");
  }

  const { error } = await sb.from("depouillement_roles").insert(record);
  if (error) { alert(error.message); return; }
  closeModal();
  await renderDepouillement(state.currentDepouillementJourId);
}

async function deleteRole(roleId) {
  if (!confirm("Retirer ce rôle du dépouillement ?")) return;
  await sb.from("depouillement_roles").delete().eq("id", roleId);
  await renderDepouillement(state.currentDepouillementJourId);
}

// ==========================================================
// ONGLET HMC (Habillage / Maquillage / Coiffure) — temps réel
// ==========================================================
async function onHmcJourChange(jourId) {
  state.currentHmcJourId = jourId || null;
  if (state.hmcRealtimeChannel) { sb.removeChannel(state.hmcRealtimeChannel); state.hmcRealtimeChannel = null; }
  const container = document.getElementById("hmc-content");
  if (!jourId) { container.innerHTML = `<div class="empty-state">Choisis un jour de tournage.</div>`; return; }
  await renderHmc(jourId);
  subscribeHmcRealtime(jourId);
}

async function syncHmcFromDepouillement() {
  const jourId = state.currentHmcJourId;
  if (!jourId) { alert("Choisis d'abord un jour de tournage."); return; }
  const { data: roles } = await sb.from("depouillement_roles").select("*").eq("jour_id", jourId);
  const { data: existing } = await sb.from("hmc_checklist").select("role_id").eq("jour_id", jourId);
  const existingRoleIds = new Set((existing || []).map((e) => e.role_id));

  const toInsert = (roles || [])
    .filter((r) => !existingRoleIds.has(r.id))
    .map((r) => {
      let nom = "", prenom = "";
      if (r.personne_id) {
        const p = state.personnes.find((x) => x.id === r.personne_id);
        if (p) { nom = p.nom; prenom = p.prenom; }
      }
      if (!nom && !prenom) { prenom = r.nom_personnage || ""; nom = ""; }
      return { jour_id: jourId, role_id: r.id, nom, prenom };
    });

  if (toInsert.length) await sb.from("hmc_checklist").insert(toInsert);
  await renderHmc(jourId);
}
document.getElementById("btn-hmc-sync").addEventListener("click", syncHmcFromDepouillement);
document.getElementById("btn-hmc-share-link").addEventListener("click", () => {
  if (!state.currentHmcJourId) { alert("Choisis d'abord un jour de tournage."); return; }
  const url = `${window.location.origin}${window.location.pathname}?mode=hmc&jour=${state.currentHmcJourId}`;
  navigator.clipboard.writeText(url).then(() => {
    alert("Lien copié dans le presse-papier.\n\nEnvoie-le aux assistants habillage/coiffure/maquillage — ils n'auront accès qu'à cette checklist, sans le reste de l'appli.\n\n" + url);
  }).catch(() => {
    prompt("Copie ce lien pour les assistants :", url);
  });
});

async function renderHmc(jourId) {
  const { data, error } = await sb.from("hmc_checklist").select("*").eq("jour_id", jourId).order("nom");
  if (error) { console.error(error); return; }
  renderHmcTable(data || []);
}

function renderHmcTable(rows) {
  const container = document.getElementById("hmc-content");
  if (!rows.length) {
    container.innerHTML = `<div class="empty-state">Aucune personne dans la checklist. Clique sur "Synchroniser depuis le dépouillement".</div>`;
    return;
  }
  container.innerHTML = `
    <table class="hmc-table">
      <thead><tr><th>Nom</th><th>Prénom</th><th>Tél</th><th>N° costume</th><th>Habillage</th><th>Coiffure</th><th>Maquillage</th></tr></thead>
      <tbody id="hmc-tbody">
        ${rows.map((r) => renderHmcRow(r)).join("")}
      </tbody>
    </table>
  `;
  rows.forEach((r) => bindHmcRow(r.id));
}
function renderHmcRow(r) {
  const allDone = r.habillage_fait && r.coiffure_fait && r.maquillage_fait;
  return `
    <tr id="hmc-row-${r.id}" class="${allDone ? "hmc-done" : ""}">
      <td><input type="text" class="hmc-inline" data-field="nom" data-id="${r.id}" value="${esc(r.nom)}" style="background:none;border:none;color:inherit;width:100px;"></td>
      <td><input type="text" class="hmc-inline" data-field="prenom" data-id="${r.id}" value="${esc(r.prenom)}" style="background:none;border:none;color:inherit;width:100px;"></td>
      <td><input type="text" class="hmc-inline" data-field="telephone" data-id="${r.id}" value="${esc(r.telephone)}" style="background:none;border:none;color:inherit;width:110px;"></td>
      <td><input type="text" class="hmc-inline" data-field="numero_costume" data-id="${r.id}" value="${esc(r.numero_costume)}" style="background:none;border:none;color:inherit;width:70px;"></td>
      <td class="check-cell">
        <input type="checkbox" data-field="habillage_fait" data-id="${r.id}" ${r.habillage_fait ? "checked" : ""}><br>
        <input type="time" data-field="habillage_heure" data-id="${r.id}" value="${r.habillage_heure ? r.habillage_heure.slice(0,5) : ""}">
      </td>
      <td class="check-cell">
        <input type="checkbox" data-field="coiffure_fait" data-id="${r.id}" ${r.coiffure_fait ? "checked" : ""}><br>
        <input type="time" data-field="coiffure_heure" data-id="${r.id}" value="${r.coiffure_heure ? r.coiffure_heure.slice(0,5) : ""}">
      </td>
      <td class="check-cell">
        <input type="checkbox" data-field="maquillage_fait" data-id="${r.id}" ${r.maquillage_fait ? "checked" : ""}><br>
        <input type="time" data-field="maquillage_heure" data-id="${r.id}" value="${r.maquillage_heure ? r.maquillage_heure.slice(0,5) : ""}">
      </td>
    </tr>
  `;
}
function bindHmcRow(rowId) {
  const row = document.getElementById("hmc-row-" + rowId);
  if (!row) return;
  row.querySelectorAll("[data-field]").forEach((el) => {
    const eventName = el.type === "checkbox" ? "change" : el.type === "time" ? "change" : "blur";
    el.addEventListener(eventName, async () => {
      const field = el.dataset.field;
      const value = el.type === "checkbox" ? el.checked : (el.value || null);
      const update = { [field]: value, updated_at: new Date().toISOString() };
      await sb.from("hmc_checklist").update(update).eq("id", rowId);
    });
  });
}

function subscribeHmcRealtime(jourId) {
  state.hmcRealtimeChannel = sb
    .channel("hmc-" + jourId)
    .on("postgres_changes", { event: "*", schema: "public", table: "hmc_checklist", filter: `jour_id=eq.${jourId}` }, (payload) => {
      if (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.id === payload.new?.id) return;
      renderHmc(jourId);
    })
    .subscribe();
}

// ==========================================================
// MODE KIOSQUE HMC (accès restreint pour les assistants habillage/coiffure/maquillage)
// ==========================================================
function initKioskModeIfNeeded() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("mode") === "hmc" && params.get("jour")) {
    document.body.classList.add("kiosk-active");
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById("tab-depouillement").classList.add("active");
    document.querySelectorAll(".subtab-panel").forEach((p) => p.classList.remove("active"));
    document.getElementById("subtab-hmc").classList.add("active");
    const jourId = params.get("jour");
    state.currentHmcJourId = jourId;
    renderHmc(jourId);
    subscribeHmcRealtime(jourId);
    return true;
  }
  return false;
}

// ==========================================================
// INIT
// ==========================================================

// ==========================================================
// ESPACE DE STOCKAGE : fichiers orphelins et compression des photos
// ==========================================================
const TABLES_CASTING = ["personnes", "documents_personne", "depouillement_jours", "depouillement_roles", "hmc_checklist", "films", "film_documents"];
let analyseStockage = null;
function moStockage(octets) { return (octets / 1024 / 1024).toFixed(octets < 10 * 1024 * 1024 ? 1 : 0).replace(".", ","); }
async function listerTousFichiers() {
  const fichiers = [];
  async function parcourir(dossier) {
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await sb.storage.from(BUCKET).list(dossier, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw error;
      for (const it of data || []) {
        const chemin = dossier ? dossier + "/" + it.name : it.name;
        if (!it.id) await parcourir(chemin); // sous-dossier
        else fichiers.push({ chemin, taille: (it.metadata && it.metadata.size) || 0, type: (it.metadata && it.metadata.mimetype) || "", modifie: it.updated_at || it.created_at });
      }
      if (!data || data.length < 1000) break;
    }
  }
  await parcourir("");
  return fichiers;
}
async function texteDeToutesLesTables() {
  let morceaux = [];
  for (const t of TABLES_CASTING) {
    for (let debut = 0; ; debut += 1000) {
      const { data, error } = await sb.from(t).select("*").range(debut, debut + 999);
      if (error) throw new Error(t + " : " + error.message);
      morceaux.push(JSON.stringify(versFormatEnregistre(data || [])));
      if (!data || data.length < 1000) break;
    }
  }
  return morceaux.join("\n");
}
function ouvrirStockage() {
  openModal(`
    <h2 style="margin-top:0">Espace de stockage</h2>
    <p style="color:var(--text-muted);font-size:13px">Le forfait gratuit autorise 1 Go de fichiers. Ici, vous pouvez supprimer les fichiers qui ne sont plus rattachés à aucune fiche, et alléger les photos trop lourdes sans changer leur aspect. Rien n'est supprimé ni modifié sans votre confirmation.</p>
    <div id="stockage-zone"><button class="btn" onclick="analyserStockage()">Analyser l'espace</button></div>
    <div style="margin-top:14px;text-align:right"><button class="btn" onclick="closeModal()">Fermer</button></div>`);
}
async function analyserStockage() {
  const z = document.getElementById("stockage-zone");
  z.innerHTML = "Analyse en cours… (cela peut prendre une minute)";
  try {
    const [fichiers, texte] = await Promise.all([listerTousFichiers(), texteDeToutesLesTables()]);
    const ilYa24h = Date.now() - 24 * 3600 * 1000;
    const orphelins = [], photosLourdes = [];
    let total = 0;
    fichiers.forEach((f) => {
      total += f.taille;
      const utilise = texte.includes("/casting-media/" + f.chemin) || texte.includes(f.chemin);
      const recent = f.modifie && new Date(f.modifie).getTime() > ilYa24h;
      if (!utilise && !recent) orphelins.push(f);
      else if (utilise && /^image\/(jpeg|png|webp)$/i.test(f.type) && f.taille > 400 * 1024) photosLourdes.push(f);
    });
    const tailleOrph = orphelins.reduce((s, f) => s + f.taille, 0);
    const tailleLourdes = photosLourdes.reduce((s, f) => s + f.taille, 0);
    analyseStockage = { orphelins, photosLourdes };
    z.innerHTML = `
      <div style="font-size:14px;line-height:1.7">
        <div><b>${fichiers.length}</b> fichiers, <b>${moStockage(total)} Mo</b> au total</div>
        <div style="margin-top:10px"><b>${orphelins.length}</b> fichiers orphelins (rattachés à aucune fiche) : <b>${moStockage(tailleOrph)} Mo</b></div>
        ${orphelins.length ? `<details style="font-size:12px;color:var(--text-muted)"><summary>Voir la liste</summary>${orphelins.slice(0, 500).map((f) => esc(f.chemin) + " — " + moStockage(f.taille) + " Mo").join("<br>")}</details>
        <button class="btn" style="margin-top:6px" onclick="supprimerOrphelins()">Supprimer ces ${orphelins.length} fichiers (${moStockage(tailleOrph)} Mo)</button>` : ""}
        <div style="margin-top:14px"><b>${photosLourdes.length}</b> photos de plus de 400 Ko : <b>${moStockage(tailleLourdes)} Mo</b></div>
        ${photosLourdes.length ? `<div style="font-size:12px;color:var(--text-muted)">Elles seront redimensionnées (1 600 pixels maximum) et recompressées en JPEG de bonne qualité. Leur adresse ne change pas : les fiches et le trombinoscope restent identiques.</div>
        <button class="btn" style="margin-top:6px" onclick="compresserPhotos()">Compresser ces ${photosLourdes.length} photos</button>` : ""}
        <div id="stockage-progres" style="margin-top:12px;font-size:13px"></div>
      </div>`;
  } catch (e) {
    z.innerHTML = `<div style="color:var(--red)">Analyse impossible : ${esc(e.message || String(e))}</div><button class="btn" onclick="analyserStockage()">Réessayer</button>`;
  }
}
async function supprimerOrphelins() {
  const liste = (analyseStockage && analyseStockage.orphelins) || [];
  if (!liste.length) return;
  if (!confirm(`Supprimer définitivement ${liste.length} fichiers qui ne sont rattachés à aucune fiche ?\n\nLes fiches, photos et documents utilisés ne sont pas touchés.`)) return;
  const p = document.getElementById("stockage-progres");
  let fait = 0, erreurs = 0;
  for (let i = 0; i < liste.length; i += 100) {
    const lot = liste.slice(i, i + 100).map((f) => f.chemin);
    const { error } = await sb.storage.from(BUCKET).remove(lot);
    if (error) erreurs += lot.length; else fait += lot.length;
    p.textContent = `Suppression : ${fait} / ${liste.length}…`;
  }
  p.innerHTML = `<b>${fait} fichiers supprimés.</b>` + (erreurs ? ` <span style="color:var(--red)">${erreurs} n'ont pas pu l'être.</span>` : "") + " Relancez l'analyse pour voir le nouvel espace.";
  analyseStockage.orphelins = [];
}
async function recompresser(blob, maxDim = 1600, qualite = 0.82) {
  const bmp = await createImageBitmap(blob);
  const ratio = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * ratio), h = Math.round(bmp.height * ratio);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return await new Promise((res) => c.toBlob(res, "image/jpeg", qualite));
}
async function compresserPhotos() {
  const liste = (analyseStockage && analyseStockage.photosLourdes) || [];
  if (!liste.length) return;
  if (!confirm(`Compresser ${liste.length} photos ?\n\nElles restent visibles aux mêmes endroits, avec un poids bien plus léger. L'opération peut prendre plusieurs minutes : gardez cette page ouverte.`)) return;
  const p = document.getElementById("stockage-progres");
  let gagne = 0, fait = 0, ignorees = 0;
  for (const f of liste) {
    try {
      const { data: blob, error } = await sb.storage.from(BUCKET).download(f.chemin);
      if (error || !blob) { ignorees++; continue; }
      const nouveau = await recompresser(blob);
      if (!nouveau || nouveau.size > blob.size * 0.85) { ignorees++; continue; }
      const { error: e2 } = await sb.storage.from(BUCKET).upload(f.chemin, nouveau, { upsert: true, contentType: "image/jpeg" });
      if (e2) { ignorees++; continue; }
      gagne += blob.size - nouveau.size; fait++;
    } catch (e) { ignorees++; }
    p.textContent = `Compression : ${fait + ignorees} / ${liste.length} — ${moStockage(gagne)} Mo gagnés…`;
  }
  p.innerHTML = `<b>${fait} photos compressées, ${moStockage(gagne)} Mo gagnés.</b>` + (ignorees ? ` (${ignorees} laissées telles quelles.)` : "") + " Relancez l'analyse pour voir le nouvel espace.";
  analyseStockage.photosLourdes = [];
}

// ==========================================================
// CONNEXION (accès réservé)
// ==========================================================
let appliDemarree = false;
async function demarrerAppli() {
  if (appliDemarree) return;
  appliDemarree = true;
  document.body.classList.remove("non-connecte");
  document.getElementById("login-screen").style.display = "none";
  await loadPersonnes();
  await loadFilms();
  await loadJours();
  initKioskModeIfNeeded();
}
function afficherConnexion(message) {
  document.body.classList.add("non-connecte");
  document.getElementById("login-screen").style.display = "flex";
  document.getElementById("login-err").textContent = message || "";
}
async function connexionCasting() {
  const btn = document.getElementById("login-btn");
  const err = document.getElementById("login-err");
  const email = document.getElementById("login-email").value.trim();
  const password = document.getElementById("login-password").value;
  btn.disabled = true; btn.textContent = "Connexion…"; err.textContent = "";
  const { error } = await sb.auth.signInWithPassword({ email, password });
  btn.disabled = false; btn.textContent = "Se connecter";
  if (error) { err.textContent = "E-mail ou mot de passe incorrect."; return; }
  const { data: test, error: e2 } = await sb.from("films").select("id").limit(1);
  if (e2) { err.textContent = "Connexion réussie, mais ce compte n'a pas accès aux données du casting."; return; }
  demarrerAppli();
}
async function deconnexionCasting() {
  if (!confirm("Se déconnecter de Casting & Figuration ?")) return;
  await sb.auth.signOut();
  location.reload();
}

// Mot de passe oublié : envoi du lien par mail
async function motDePasseOublie() {
  const err = document.getElementById("login-err");
  const email = document.getElementById("login-email").value.trim();
  if (!email) { err.textContent = "Tapez d'abord votre adresse e-mail ci-dessus."; return; }
  err.textContent = "Envoi…";
  await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  err.textContent = "Si cette adresse a un compte, un e-mail vient d'être envoyé (pensez aux indésirables).";
}

// Choix du nouveau mot de passe après clic sur le lien reçu
function afficherNouveauMdp() {
  document.body.classList.add("non-connecte");
  document.getElementById("login-screen").style.display = "flex";
  document.getElementById("login-form").style.display = "none";
  document.getElementById("reset-form").style.display = "block";
}
async function validerNouveauMdp() {
  const err = document.getElementById("reset-err");
  const m1 = document.getElementById("reset-password").value;
  const m2 = document.getElementById("reset-password2").value;
  if (m1.length < 8) { err.textContent = "Le mot de passe doit faire au moins 8 caractères."; return; }
  if (m1 !== m2) { err.textContent = "Les deux mots de passe ne sont pas identiques."; return; }
  err.textContent = "Enregistrement…";
  const { error } = await sb.auth.updateUser({ password: m1 });
  if (error) { err.textContent = "Impossible d'enregistrer : le lien a peut-être expiré. Redemandez-en un."; return; }
  history.replaceState(null, "", location.pathname + location.search);
  document.getElementById("reset-form").style.display = "none";
  document.getElementById("login-form").style.display = "block";
  demarrerAppli();
}
sb.auth.onAuthStateChange((evt) => { if (evt === "PASSWORD_RECOVERY") afficherNouveauMdp(); });

(async function init() {
  const { data } = await sb.auth.getSession();
  if (LIEN_REINIT) { afficherNouveauMdp(); return; }
  if (data && data.session) demarrerAppli();
  else afficherConnexion(ERREUR_LIEN ? "Ce lien n'est plus valable. Redemandez-en un avec « Mot de passe oublié ? »." : "");
})();

// ==========================================================
// ONGLET INVITATIONS THÉÂTRE (agenda)
// Les invitations sont rangées dans l'espace de stockage privé : invitations/agenda.json
// et les fichiers (carton, flyer, PDF) dans invitations/fichiers/.
// ==========================================================
const INV_CHEMIN = "invitations/agenda.json";
const INV_STATUTS = { a_repondre: "À répondre", accepte: "J'y vais", decline: "Décliné", vu: "Vu" };
const inv = { liste: [], charge: false, mois: null, fichiers: [] };

async function invCharger() {
  try {
    const { data, error } = await sb.storage.from(BUCKET).download(INV_CHEMIN);
    if (error) throw error;
    const j = JSON.parse(await data.text());
    inv.liste = Array.isArray(j.invitations) ? j.invitations : [];
  } catch (e) {
    // Pas encore d'agenda (premier usage) : on part d'une liste vide
    if (!/not.?found|404|Object not found/i.test(String((e && (e.message || e.statusCode)) || e))) console.warn("Invitations", e);
    inv.liste = inv.liste || [];
  }
  inv.charge = true;
}
async function invEnregistrer() {
  const blob = new Blob([JSON.stringify({ invitations: inv.liste, maj: new Date().toISOString() }, null, 1)], { type: "application/json" });
  const { error } = await sb.storage.from(BUCKET).upload(INV_CHEMIN, blob, { upsert: true, contentType: "application/json", cacheControl: "0" });
  if (error) { alert("L'agenda n'a pas pu être enregistré : " + (error.message || error)); return false; }
  return true;
}
function invDateLongue(d) {
  if (!d) return "Date ?";
  const dt = new Date(d + "T12:00:00");
  return dt.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short", year: dt.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
}
function invAujourdhui() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function invNouvelId() { return "inv_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// ---- Ajout : mail collé + fichiers glissés ----
function invMajFichiers() {
  const z = document.getElementById("inv-fichiers-liste");
  z.innerHTML = inv.fichiers.map((f, i) => `<span style="display:inline-block; background:var(--surface-2); border:1px solid var(--border); border-radius:6px; padding:2px 8px; margin:2px;">📎 ${esc(f.name)} <a href="#" onclick="event.preventDefault(); inv.fichiers.splice(${i},1); invMajFichiers();" style="color:var(--red);">✕</a></span>`).join("");
}
function invAjouterFichiers(liste) {
  [...liste].forEach((f) => { if (/^image\/|pdf$/i.test(f.type) || /\.(pdf|jpe?g|png|heic|webp)$/i.test(f.name)) inv.fichiers.push(f); });
  invMajFichiers();
}
async function invLire() {
  const texte = document.getElementById("inv-mail").value.trim();
  const status = document.getElementById("inv-status");
  if (!texte && !inv.fichiers.length) { status.textContent = "Collez le mail ou glissez l'invitation d'abord."; return; }
  status.innerHTML = `<span class="spinner"></span> Lecture de l'invitation…`;
  try {
    const images = [], pdfs = [];
    for (const f of inv.fichiers) {
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) pdfs.push({ data: await fileToBase64(f) });
      else images.push({ data: await redimensionnerImagePourAnalyse(f, 1600, 0.85), mediaType: "image/jpeg" });
    }
    const res = await fetch("/api/extract-invitation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texte, images, pdfs, aujourdhui: invAujourdhui() }) });
    let json; try { json = await res.json(); } catch (e) { throw new Error("Le serveur n'a pas répondu (code " + res.status + "). Réessayez avec un fichier plus léger."); }
    if (json.error) throw new Error(json.error);
    const trouvees = (json.extracted || []).filter((x) => x && (x.spectacle || x.date || x.theatre));
    if (!trouvees.length) { status.textContent = "Je n'ai pas trouvé d'invitation dans ce mail. Utilisez « Saisir à la main »."; return; }
    status.textContent = trouvees.length > 1 ? trouvees.length + " dates trouvées : vérifiez et cochez celles à mettre dans l'agenda." : "Vérifiez les informations puis ajoutez à l'agenda.";
    invAfficherApercu(trouvees, texte);
  } catch (e) {
    status.textContent = "Lecture impossible : " + e.message;
  }
}
const INV_CHAMPS = [
  ["spectacle", "Spectacle", "text"], ["theatre", "Théâtre / lieu", "text"], ["date", "Date", "date"], ["heure", "Heure", "time"],
  ["date_fin", "Jusqu'au (si période)", "date"], ["adresse", "Adresse", "text"], ["invite_par", "Invité·e par", "text"],
  ["comediens", "Comédien·nes", "text"], ["mise_en_scene", "Mise en scène", "text"], ["contact", "Contact pour répondre", "text"],
  ["places", "Places", "text"], ["reponse_avant", "Répondre avant le", "date"], ["lien", "Lien (réservation / infos)", "text"],
];
function invChampsHtml(x, pref) {
  return `<div class="field-row">` + INV_CHAMPS.map(([k, lab, t]) =>
    `<div class="field" style="min-width:${t === "text" ? 200 : 140}px;"><label>${lab}</label><input type="${t}" data-k="${k}" id="${pref}-${k}" value="${esc(x[k] || "")}"></div>`).join("") +
    `</div><div class="field"><label>Notes</label><textarea data-k="notes" id="${pref}-notes" style="width:100%; min-height:44px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:8px; padding:6px; font-family:var(--font-ui);">${esc(x.notes || "")}</textarea></div>`;
}
function invLireChamps(racine) {
  const o = {};
  racine.querySelectorAll("[data-k]").forEach((el) => { o[el.dataset.k] = el.value.trim(); });
  return o;
}
function invAfficherApercu(trouvees, texte) {
  const z = document.getElementById("inv-apercu");
  inv.apercuMail = texte;
  z.innerHTML = trouvees.map((x, i) => `
    <fieldset class="inv-bloc" style="margin-top:12px;">
      <legend><label><input type="checkbox" class="inv-coche" checked> ${trouvees.length > 1 ? "Date " + (i + 1) : "Invitation"}</label></legend>
      ${invChampsHtml(x, "inv-ap" + i)}
    </fieldset>`).join("") +
    `<div style="display:flex; gap:8px; margin-top:10px;"><button class="btn" id="btn-inv-ajouter">Ajouter à l'agenda</button><button class="btn secondary" onclick="document.getElementById('inv-apercu').innerHTML=''; document.getElementById('inv-status').textContent='';">Annuler</button></div>`;
  document.getElementById("btn-inv-ajouter").onclick = invAjouterDepuisApercu;
}
async function invAjouterDepuisApercu() {
  const btn = document.getElementById("btn-inv-ajouter");
  const blocs = [...document.querySelectorAll("#inv-apercu .inv-bloc")].filter((b) => b.querySelector(".inv-coche").checked);
  if (!blocs.length) return;
  const sansDate = blocs.some((b) => !b.querySelector('[data-k="date"]').value);
  if (sansDate && !confirm("Une invitation n'a pas de date : elle n'apparaîtra pas dans le calendrier, seulement dans la liste. Continuer ?")) return;
  btn.disabled = true; btn.textContent = "Enregistrement…";
  try {
    // Le fichier de l'invitation est gardé une fois, partagé par toutes les dates
    const fichiers = [];
    for (const f of inv.fichiers) {
      const ext = (f.name.split(".").pop() || "bin").toLowerCase();
      const chemin = `invitations/fichiers/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(chemin, f, { contentType: f.type || undefined });
      if (error) throw error;
      fichiers.push({ chemin, nom: f.name });
    }
    await invCharger();
    blocs.forEach((b) => inv.liste.push({ id: invNouvelId(), ...invLireChamps(b), statut: "a_repondre", fichiers, mail: inv.apercuMail || "", cree_le: new Date().toISOString() }));
    if (!(await invEnregistrer())) return;
    const premiere = invLireChamps(blocs[0]).date;
    if (premiere) inv.mois = premiere.slice(0, 7);
    document.getElementById("inv-mail").value = ""; inv.fichiers = []; invMajFichiers();
    document.getElementById("inv-apercu").innerHTML = "";
    document.getElementById("inv-status").textContent = blocs.length > 1 ? blocs.length + " invitations ajoutées à l'agenda." : "Invitation ajoutée à l'agenda.";
    invRendre();
  } catch (e) {
    alert("Enregistrement impossible : " + (e.message || e));
  } finally { if (btn) { btn.disabled = false; btn.textContent = "Ajouter à l'agenda"; } }
}

// ---- Agenda (calendrier du mois) ----
function invDuJour(d) {
  return inv.liste.filter((x) => x.date && (x.date === d || (x.date_fin && x.date < d && d <= x.date_fin)))
    .sort((a, b) => (a.heure || "99").localeCompare(b.heure || "99"));
}
function invRendreCalendrier() {
  if (!inv.mois) inv.mois = invAujourdhui().slice(0, 7);
  const [a, m] = inv.mois.split("-").map(Number);
  document.getElementById("inv-mois").textContent = new Date(a, m - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const premier = new Date(a, m - 1, 1);
  const decal = (premier.getDay() + 6) % 7; // lundi en premier
  const debut = new Date(a, m - 1, 1 - decal);
  const auj = invAujourdhui();
  let h = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map((j) => `<div class="jsem">${j}</div>`).join("");
  for (let i = 0; i < 42; i++) {
    const d = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate() + i);
    if (i >= 35 && d.getMonth() !== m - 1) break;
    const iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    const evs = invDuJour(iso);
    h += `<div class="jour${d.getMonth() !== m - 1 ? " hors" : ""}${iso === auj ? " auj" : ""}"><div class="num">${d.getDate()}</div>` +
      evs.map((x) => `<button type="button" class="inv-chip ${x.statut || ""}${x.date !== iso ? " periode" : ""}" title="${esc((x.heure || "") + " " + (x.spectacle || "") + " — " + (x.theatre || ""))}" onclick="invOuvrir('${x.id}')">${x.heure && x.date === iso ? esc(x.heure) + " " : ""}${esc(x.spectacle || x.theatre || "Invitation")}</button>`).join("") + `</div>`;
  }
  document.getElementById("inv-cal").innerHTML = h;
}
function invChangerMois(delta) {
  const [a, m] = inv.mois.split("-").map(Number);
  const d = new Date(a, m - 1 + delta, 1);
  inv.mois = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  invRendreCalendrier();
}

// ---- Liste ----
function invRendreListe() {
  const auj = invAujourdhui();
  const toutes = document.getElementById("inv-voir-passees").checked;
  const liste = inv.liste.filter((x) => toutes || !x.date || (x.date_fin || x.date) >= auj)
    .sort((a, b) => ((a.date || "9999") + (a.heure || "")).localeCompare((b.date || "9999") + (b.heure || "")));
  const z = document.getElementById("inv-liste");
  if (!liste.length) { z.innerHTML = `<div style="color:var(--text-muted); font-size:13px;">Aucune invitation à venir.</div>`; return; }
  z.innerHTML = liste.map((x) => {
    const urgent = x.statut === "a_repondre" && x.reponse_avant && x.reponse_avant <= new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    return `<div class="inv-carte" style="${x.statut === "decline" ? "opacity:.55;" : ""}">
      <div class="quand">${esc(invDateLongue(x.date))}${x.heure ? `<small>${esc(x.heure)}</small>` : ""}${x.date_fin ? `<small>→ ${esc(invDateLongue(x.date_fin))}</small>` : ""}</div>
      <div class="quoi"><b>${esc(x.spectacle || "Spectacle ?")}</b>${x.theatre ? " · " + esc(x.theatre) : ""}
        ${x.invite_par ? `<div style="color:var(--text-muted);">Invité·e par ${esc(x.invite_par)}</div>` : ""}
        ${x.comediens ? `<div style="color:var(--text-muted);">Avec ${esc(x.comediens)}</div>` : ""}
        ${(x.ajouts || []).length ? `<div style="color:var(--text-muted);">📝 ${x.ajouts.length} information(s) ajoutée(s)</div>` : ""}
        ${x.reponse_avant ? `<div style="color:${urgent ? "var(--red)" : "var(--text-muted)"}; ${urgent ? "font-weight:700;" : ""}">Répondre avant le ${esc(invDateLongue(x.reponse_avant))}</div>` : ""}
      </div>
      <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-end;">
        <select onchange="invChangerStatut('${x.id}', this.value)" class="inv-statut">${Object.entries(INV_STATUTS).map(([k, v]) => `<option value="${k}" ${x.statut === k ? "selected" : ""}>${v}</option>`).join("")}</select>
        <button class="btn secondary" style="padding:4px 10px; font-size:12px;" onclick="invOuvrir('${x.id}')">Détails</button>
      </div>
    </div>`;
  }).join("");
}
function invRendre() { invRendreCalendrier(); invRendreListe(); }
async function invChangerStatut(id, statut) {
  const x = inv.liste.find((i) => i.id === id); if (!x) return;
  x.statut = statut;
  await invEnregistrer();
  invRendre();
}

// ---- Détail / modification ----
async function invOuvrir(id) {
  const x = inv.liste.find((i) => i.id === id); if (!x) return;
  openModal(`
    <span class="close-x" onclick="closeModalAvecConfirmation()">×</span>
    <h2>${esc(x.spectacle || "Invitation")}</h2>
    <div id="inv-modal">${invChampsHtml(x, "inv-ed")}</div>
    <div class="field"><label>Réponse</label><select id="inv-ed-statut">${Object.entries(INV_STATUTS).map(([k, v]) => `<option value="${k}" ${x.statut === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
    ${(x.fichiers || []).length ? `<div style="margin:8px 0;">${x.fichiers.map((f, i) => `<button class="btn secondary" style="margin:2px;" onclick="invVoirFichier('${x.id}', ${i})">📎 ${esc(f.nom)}</button>`).join("")}</div>` : ""}
    <fieldset style="margin-top:10px;">
      <legend>Informations ajoutées</legend>
      <div id="inv-ajouts">${invAjoutsHtml(x)}</div>
      <textarea id="inv-ajout-texte" placeholder="Collez un mail (réponse, confirmation, changement d'horaire…) ou écrivez une note" style="width:100%; min-height:70px; background:var(--surface-2); border:1px solid var(--border); color:var(--text); border-radius:8px; padding:6px; margin-top:6px; font-family:var(--font-ui);"></textarea>
      <div id="inv-ajout-drop" class="inv-drop" style="margin-top:6px; padding:8px;">Glissez un fichier ici (image, PDF) — ou cliquez</div>
      <input type="file" id="inv-ajout-fichier" multiple style="display:none;">
      <div id="inv-ajout-liste" style="font-size:12px; margin-top:4px;"></div>
      <button class="btn secondary" style="margin-top:6px;" onclick="invAjouterInfo('${x.id}')">+ Ajouter cette information</button>
    </fieldset>
    ${x.mail ? `<details style="margin:8px 0;"><summary style="cursor:pointer; color:var(--text-muted); font-size:13px;">Mail d'origine</summary><div style="white-space:pre-wrap; font-size:12px; background:var(--surface-2); border-radius:8px; padding:8px; max-height:240px; overflow:auto;">${esc(x.mail)}</div></details>` : ""}
    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:12px;">
      <button class="btn" onclick="invEnregistrerModal('${x.id}')">Enregistrer</button>
      <button class="btn secondary" onclick="invExporterIcs('${x.id}')">Ajouter à mon agenda (téléphone)</button>
      ${x.lien ? `<button class="btn secondary" onclick="window.open('${esc(/^https?:/i.test(x.lien) ? x.lien : "https://" + x.lien).replace(/'/g, "%27")}', '_blank', 'noopener')">Ouvrir le lien</button>` : ""}
      <button class="btn danger" onclick="invSupprimer('${x.id}')" style="margin-left:auto;">Supprimer</button>
    </div>`);
  invBrancherAjout();
}
function invAjoutsHtml(x) {
  const l = x.ajouts || [];
  if (!l.length) return `<div style="font-size:12px; color:var(--text-muted);">Aucune pour l'instant.</div>`;
  return l.map((a, i) => `<div style="background:var(--surface-2); border:1px solid var(--border); border-radius:8px; padding:6px 8px; margin-bottom:6px; font-size:12px;">
    <div style="display:flex; color:var(--text-muted); margin-bottom:3px;"><span>${esc(new Date(a.date).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</span>
      <a href="#" style="margin-left:auto; color:var(--red);" onclick="event.preventDefault(); invSupprimerInfo('${x.id}', ${i})">Supprimer</a></div>
    ${a.texte ? `<div style="white-space:pre-wrap; max-height:180px; overflow:auto;">${esc(a.texte)}</div>` : ""}
    ${(a.fichiers || []).map((f, k) => `<button class="btn secondary" style="margin:3px 3px 0 0; padding:3px 8px; font-size:12px;" onclick="invVoirFichierAjout('${x.id}', ${i}, ${k})">📎 ${esc(f.nom)}</button>`).join("")}
  </div>`).join("");
}
function invBrancherAjout() {
  inv.ajoutFichiers = [];
  const drop = document.getElementById("inv-ajout-drop"), input = document.getElementById("inv-ajout-fichier");
  if (!drop) return;
  const maj = () => { document.getElementById("inv-ajout-liste").innerHTML = inv.ajoutFichiers.map((f) => "📎 " + esc(f.name)).join(" · "); };
  const ajouter = (fl) => { [...fl].forEach((f) => inv.ajoutFichiers.push(f)); maj(); };
  drop.onclick = () => input.click();
  input.onchange = () => { ajouter(input.files); input.value = ""; };
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("dragover"); }));
  drop.addEventListener("drop", (e) => ajouter(e.dataTransfer.files));
  const t = document.getElementById("inv-ajout-texte");
  t.addEventListener("dragover", (e) => { if ([...(e.dataTransfer || {}).types || []].includes("Files")) e.preventDefault(); });
  t.addEventListener("drop", (e) => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); ajouter(e.dataTransfer.files); } });
}
async function invAjouterInfo(id) {
  const x = inv.liste.find((i) => i.id === id); if (!x) return;
  const texte = document.getElementById("inv-ajout-texte").value.trim();
  if (!texte && !inv.ajoutFichiers.length) { alert("Collez un mail, écrivez une note ou glissez un fichier."); return; }
  try {
    const fichiers = [];
    for (const f of inv.ajoutFichiers) {
      const ext = (f.name.split(".").pop() || "bin").toLowerCase();
      const chemin = `invitations/fichiers/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(chemin, f, { contentType: f.type || undefined });
      if (error) throw error;
      fichiers.push({ chemin, nom: f.name });
    }
    x.ajouts = x.ajouts || [];
    x.ajouts.push({ date: new Date().toISOString(), texte, fichiers });
    if (!(await invEnregistrer())) return;
    document.getElementById("inv-ajouts").innerHTML = invAjoutsHtml(x);
    document.getElementById("inv-ajout-texte").value = "";
    inv.ajoutFichiers = []; document.getElementById("inv-ajout-liste").innerHTML = "";
    state.modalModifie = false;
    invRendreListe();
  } catch (e) { alert("Ajout impossible : " + (e.message || e)); }
}
async function invSupprimerInfo(id, i) {
  const x = inv.liste.find((k) => k.id === id); if (!x || !x.ajouts || !x.ajouts[i]) return;
  if (!confirm("Supprimer cette information ?")) return;
  const [a] = x.ajouts.splice(i, 1);
  if (await invEnregistrer()) {
    const chemins = (a.fichiers || []).map((f) => f.chemin);
    if (chemins.length) await sb.storage.from(BUCKET).remove(chemins);
    document.getElementById("inv-ajouts").innerHTML = invAjoutsHtml(x);
    invRendreListe();
  }
}
async function invVoirFichierAjout(id, i, k) {
  const x = inv.liste.find((z) => z.id === id); const f = x && x.ajouts && x.ajouts[i] && (x.ajouts[i].fichiers || [])[k]; if (!f) return;
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.chemin, 3600);
  if (error || !data) { if (w) w.close(); alert("Fichier introuvable."); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}
async function invEnregistrerModal(id) {
  const x = inv.liste.find((i) => i.id === id); if (!x) return;
  Object.assign(x, invLireChamps(document.getElementById("inv-modal")), { statut: document.getElementById("inv-ed-statut").value });
  if (await invEnregistrer()) { closeModal(); invRendre(); }
}
async function invSupprimer(id) {
  if (!confirm("Supprimer cette invitation de l'agenda ?")) return;
  const x = inv.liste.find((i) => i.id === id);
  inv.liste = inv.liste.filter((i) => i.id !== id);
  if (await invEnregistrer()) {
    // Le fichier n'est effacé que si aucune autre date de la même invitation ne l'utilise
    const encore = new Set(inv.liste.flatMap((i) => (i.fichiers || []).map((f) => f.chemin)));
    const aEffacer = ((x && x.fichiers) || []).map((f) => f.chemin).filter((c) => !encore.has(c))
      .concat(((x && x.ajouts) || []).flatMap((a) => (a.fichiers || []).map((f) => f.chemin)));
    if (aEffacer.length) await sb.storage.from(BUCKET).remove(aEffacer);
    closeModal(); invRendre();
  }
}
async function invVoirFichier(id, i) {
  const x = inv.liste.find((k) => k.id === id); const f = x && (x.fichiers || [])[i]; if (!f) return;
  const w = window.open("", "_blank");
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(f.chemin, 3600);
  if (error || !data) { if (w) w.close(); alert("Fichier introuvable."); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}
function invExporterIcs(id) {
  const x = inv.liste.find((k) => k.id === id); if (!x || !x.date) { alert("Ajoutez d'abord une date."); return; }
  const d = x.date.replace(/-/g, "");
  const echap = (t) => String(t || "").replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => "\\" + c).replace(/\n/g, "\\n");
  let debut, fin;
  if (x.heure) {
    const [hh, mm] = x.heure.split(":").map(Number);
    const f = new Date(2000, 0, 1, hh + 2, mm);
    debut = `DTSTART;TZID=Europe/Paris:${d}T${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`;
    fin = `DTEND;TZID=Europe/Paris:${d}T${String(f.getHours()).padStart(2, "0")}${String(f.getMinutes()).padStart(2, "0")}00`;
  } else {
    const lendemain = new Date(x.date + "T12:00:00"); lendemain.setDate(lendemain.getDate() + 1);
    debut = `DTSTART;VALUE=DATE:${d}`; fin = `DTEND;VALUE=DATE:${lendemain.toISOString().slice(0, 10).replace(/-/g, "")}`;
  }
  const desc = [x.invite_par && "Invité·e par " + x.invite_par, x.comediens && "Avec " + x.comediens, x.contact && "Contact : " + x.contact, x.places && "Places : " + x.places, x.notes, x.lien].filter(Boolean).join("\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Casting Figuration//Invitations//FR", "BEGIN:VEVENT",
    "UID:" + x.id + "@casting-figuration", "DTSTAMP:" + new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z", debut, fin,
    "SUMMARY:" + echap("🎭 " + (x.spectacle || "Théâtre")), "LOCATION:" + echap([x.theatre, x.adresse].filter(Boolean).join(", ")),
    "DESCRIPTION:" + echap(desc), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = (x.spectacle || "invitation").replace(/[^\w\-]+/g, "_").slice(0, 40) + ".ics";
  document.body.appendChild(a); a.click(); a.remove();
}

// ---- Branchements ----
(function brancherInvitations() {
  const drop = document.getElementById("inv-drop"), input = document.getElementById("inv-fichier");
  if (!drop) return;
  drop.addEventListener("click", () => input.click());
  input.addEventListener("change", () => { invAjouterFichiers(input.files); input.value = ""; });
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("dragover"); }));
  drop.addEventListener("drop", (e) => invAjouterFichiers(e.dataTransfer.files));
  // On peut aussi glisser le fichier directement sur la zone du mail
  const mail = document.getElementById("inv-mail");
  mail.addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
  mail.addEventListener("drop", (e) => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); invAjouterFichiers(e.dataTransfer.files); } });
  document.getElementById("btn-inv-lire").addEventListener("click", invLire);
  document.getElementById("btn-inv-manuel").addEventListener("click", () => { invAfficherApercu([{ date: invAujourdhui() }], document.getElementById("inv-mail").value.trim()); document.getElementById("inv-status").textContent = ""; });
  document.getElementById("btn-inv-prec").addEventListener("click", () => invChangerMois(-1));
  document.getElementById("btn-inv-suiv").addEventListener("click", () => invChangerMois(1));
  document.getElementById("btn-inv-auj").addEventListener("click", () => { inv.mois = invAujourdhui().slice(0, 7); invRendreCalendrier(); });
  document.getElementById("inv-voir-passees").addEventListener("change", invRendreListe);
  const onglet = document.querySelector('.tab-btn[data-tab="invitations"]');
  if (onglet) onglet.addEventListener("click", async () => {
    if (!inv.charge) { document.getElementById("inv-liste").innerHTML = `<span class="spinner"></span> Chargement…`; await invCharger(); }
    invRendre();
  });
})();
