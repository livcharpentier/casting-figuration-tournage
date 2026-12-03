// api/extract-invitation.js
// Fonction serverless Vercel : lit une invitation au théâtre (mail collé + image ou PDF de l'invitation)
// et renvoie les informations pour l'agenda (spectacle, lieu, date, heure...).
// Nécessite la variable d'environnement ANTHROPIC_API_KEY sur Vercel.

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) { res.status(500).json({ error: "ANTHROPIC_API_KEY manquante sur le serveur (Vercel > Settings > Environment Variables)." }); return; }

  try {
    const { texte, images = [], pdfs = [], aujourdhui } = req.body || {};
    if (!texte && !images.length && !pdfs.length) { res.status(400).json({ error: "Collez le mail ou glissez l'invitation." }); return; }

    const jour = aujourdhui || new Date().toISOString().slice(0, 10);
    const consigne = `Voici une invitation à un spectacle (théâtre, lecture, showcase, avant-première...) reçue par une directrice de casting : le mail d'invitation et/ou l'image/PDF de l'invitation (carton, flyer, affiche). Nous sommes le ${jour} : si l'année n'est pas écrite, prends la prochaine date à venir.

Renvoie UNIQUEMENT un tableau JSON valide (rien avant, rien après, pas de balises markdown). Un élément par date de représentation à laquelle la personne est invitée (si plusieurs dates précises sont proposées, un élément par date, 12 au maximum ; si c'est une période "du ... au ..." sans date précise, un seul élément avec date = premier jour et date_fin = dernier jour). Clés exactes :
[
  {
    "spectacle": "",       // titre du spectacle
    "theatre": "",         // nom du lieu (théâtre, salle)
    "adresse": "",         // adresse du lieu si indiquée
    "date": "",            // AAAA-MM-JJ
    "date_fin": "",        // AAAA-MM-JJ seulement pour une période, sinon ""
    "heure": "",           // HH:MM (24 h), "" si inconnue
    "invite_par": "",      // qui invite : comédien·ne, compagnie, attaché·e de presse, agent...
    "comediens": "",       // comédien·nes cité·es (distribution), séparé·es par des virgules
    "mise_en_scene": "",   // metteur·se en scène si indiqué
    "contact": "",         // e-mail ou téléphone pour répondre / réserver
    "places": "",          // nombre de places / "+1" si indiqué
    "reponse_avant": "",   // AAAA-MM-JJ : date limite pour confirmer, sinon ""
    "lien": "",            // lien de réservation ou d'information
    "notes": ""            // autres infos utiles (code invitation, mot de passe de réservation, tarif pro, durée...)
  }
]
N'invente rien : laisse "" quand l'information n'apparaît pas.`;

    const content = [];
    pdfs.slice(0, 2).forEach((p) => content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data } }));
    images.slice(0, 4).forEach((im) => content.push({ type: 'image', source: { type: 'base64', media_type: im.mediaType || 'image/jpeg', data: im.data } }));
    content.push({ type: 'text', text: consigne + (texte ? `\n\nTexte du mail :\n"""\n${String(texte).slice(0, 20000)}\n"""` : '') });

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 3000,
        messages: [{ role: 'user', content }, { role: 'assistant', content: '[' }],
      }),
    });
    if (!response.ok) { res.status(502).json({ error: `Erreur API Anthropic: ${await response.text()}` }); return; }
    const data = await response.json();
    const bloc = (data.content || []).find((b) => b.type === 'text');
    let raw = '[' + (bloc ? bloc.text : '').replace(/```json/gi, '').replace(/```/g, '').trim();
    let extracted;
    try { extracted = JSON.parse(raw); }
    catch (e) {
      const a = raw.indexOf('['), b = raw.lastIndexOf(']');
      try { extracted = JSON.parse(raw.slice(a, b + 1)); }
      catch (e2) { res.status(502).json({ error: "Réponse IA illisible, réessayez.", raw }); return; }
    }
    res.status(200).json({ extracted: Array.isArray(extracted) ? extracted : [extracted] });
  } catch (err) {
    res.status(500).json({ error: err.message || String(err) });
  }
}
