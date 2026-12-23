const CHAMPS = [
  "competence",
  "objectifs",
  "prerequis",
  "materiel",
  "activites_professeur",
  "activites_eleves",
  "introduction",
  "definitions",
  "explications",
  "regles",
  "exemples",
  "exercices",
  "corrige",
  "trace_ecrite",
  "observations",
  "evaluation",
  "remediation"
];

exports.handler = async (event) => {
  const reponse = (statusCode, data) => ({
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(data)
  });

  const erreur = (statusCode, message) =>
    reponse(statusCode, {
      succes: false,
      erreur: message,
      error: message
    });

  if (event.httpMethod !== "POST") {
    return erreur(405, "Méthode non autorisée.");
  }

  const SUPABASE_URL =
    (process.env.SUPABASE_URL || "").replace(/\/$/, "");

  const SUPABASE_KEY =
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY;

  const OPENAI_KEY = process.env.OPENAI_API_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY || !OPENAI_KEY) {
    console.error("Variables serveur manquantes.");
    return erreur(
      500,
      "Configuration serveur incomplète. Vérifiez les variables Netlify."
    );
  }

  try {
    // 1. Vérification du jeton de connexion
    const headers = event.headers || {};
    const authHeader =
      headers.authorization ||
      headers.Authorization ||
      "";

    const match = authHeader.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return erreur(
        401,
        "Connexion nécessaire. Reconnectez-vous."
      );
    }

    const token = match[1];

    const supabaseHeaders = {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    };

    // 2. Vérifier l'utilisateur
    const authResponse = await fetch(
      `${SUPABASE_URL}/auth/v1/user`,
      { headers: supabaseHeaders }
    );

    if (!authResponse.ok) {
      return erreur(
        401,
        "Session expirée. Reconnectez-vous."
      );
    }

    const user = await authResponse.json();

    // 3. Vérifier le profil
    const profileResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?select=role&id=eq.${encodeURIComponent(user.id)}`,
      { headers: supabaseHeaders }
    );

    if (!profileResponse.ok) {
      console.error(
        "Erreur profil :",
        await profileResponse.text()
      );

      return erreur(
        403,
        "Impossible de vérifier votre profil Supabase."
      );
    }

    const profiles = await profileResponse.json();
    const profile = profiles[0];

    if (!profile) {
      return erreur(
        403,
        "Profil utilisateur introuvable."
      );
    }

    const isAdmin =
      String(profile.role || "").trim().toLowerCase() === "admin";

    // 4. Vérifier le ticket ou l'abonnement
    if (!isAdmin) {
      const abonnementResponse = await fetch(
        `${SUPABASE_URL}/rest/v1/rpc/mon_abonnement_actif`,
        {
          method: "POST",
          headers: supabaseHeaders,
          body: "{}"
        }
      );

      if (!abonnementResponse.ok) {
        console.error(
          "Erreur abonnement :",
          await abonnementResponse.text()
        );

        return erreur(
          403,
          "Vérification de l'abonnement impossible."
        );
      }

      const abonnement = await abonnementResponse.json();

      const actif =
        abonnement === true ||
        (
          Array.isArray(abonnement) &&
          abonnement.some(v =>
            v === true ||
            v?.success === true ||
            v?.actif === true
          )
        ) ||
        (
          abonnement &&
          typeof abonnement === "object" &&
          (
            abonnement.success === true ||
            abonnement.actif === true ||
            abonnement.abonnement_actif === true
          )
        );

      if (!actif) {
        return erreur(
          403,
          "Aucun abonnement ou ticket actif. Activez un ticket."
        );
      }
    }

    // 5. Récupérer les données du formulaire
    let body;

    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return erreur(400, "Données JSON invalides.");
    }

    const classe = String(body.classe || "").trim();
    const matiere = String(body.matiere || "").trim();
    const lecon = String(body.lecon || "").trim();

    const programme = String(
      body.programme || "Programme scolaire du Niger"
    ).trim();

    const consignes = String(body.consignes || "").trim();

    if (!matiere || !lecon) {
      return erreur(
        400,
        "La matière et la leçon sont obligatoires."
      );
    }

    if (
      classe.length > 100 ||
      matiere.length > 150 ||
      lecon.length > 500 ||
      programme.length > 2000 ||
      consignes.length > 2000
    ) {
      return erreur(400, "Certains champs sont trop longs.");
    }

    // 6. Préparer la structure de la fiche
    const structure = Object.fromEntries(
      CHAMPS.map(champ => [champ, ""])
    );

    const prompt = `
Tu es un spécialiste de la préparation pédagogique
et du système éducatif du Niger.

Prépare une fiche pédagogique complète,
claire et adaptée au niveau scolaire demandé.

CLASSE : ${classe}
MATIÈRE : ${matiere}
LEÇON : ${lecon}
PROGRAMME : ${programme}
CONSIGNES : ${consignes || "Aucune"}

La fiche doit contenir :
- La compétence visée.
- Les objectifs pédagogiques.
- Les prérequis.
- Le matériel didactique.
- Les activités du professeur.
- Les activités des élèves.
- L'introduction.
- Les définitions.
- Les explications.
- Les règles et propriétés.
- Les exemples corrigés.
- Les exercices.
- Les corrigés détaillés.
- La trace écrite.
- Les observations.
- L'évaluation.
- La remédiation.

Sépare clairement les activités du professeur
et celles des élèves.

Ne fabrique pas de références officielles.
Si le programme officiel n'est pas fourni,
présente le contenu comme une proposition à vérifier.

Réponds uniquement avec un objet JSON valide.
Chaque valeur doit être une chaîne en français.

${JSON.stringify(structure, null, 2)}
`;

    // 7. Appel du service IA
    const aiResponse = await fetch(
      "https://api.openai.com/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${OPENAI_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          response_format: {
            type: "json_object"
          },
          messages: [
            {
              role: "system",
              content:
                "Tu es un expert en pédagogie. Réponds exclusivement en JSON valide et en français."
            },
            {
              role: "user",
              content: prompt
            }
          ],
          max_tokens: 5000,
          temperature: 0.4
        })
      }
    );

    if (!aiResponse.ok) {
      console.error(
        "Erreur API IA :",
        aiResponse.status,
        await aiResponse.text()
      );

      return erreur(
        502,
        "Le service IA n'a pas répondu. Vérifiez la clé API et le crédit OpenAI."
      );
    }

    const result = await aiResponse.json();

    const contenu =
      result.choices?.[0]?.message?.content;

    if (!contenu) {
      return erreur(
        502,
        "Aucun contenu pédagogique reçu."
      );
    }

    // 8. Lire la fiche générée
    let parsed;

    try {
      parsed = JSON.parse(contenu);
    } catch {
      console.error("Réponse JSON IA invalide :", contenu);
      return erreur(
        502,
        "La réponse IA est invalide. Veuillez réessayer."
      );
    }

    const fiche = {};

    for (const champ of CHAMPS) {
      const valeur = parsed[champ];

      fiche[champ] =
        typeof valeur === "string"
          ? valeur
          : valeur == null
            ? ""
            : JSON.stringify(valeur);
    }

    // 9. Réponse attendue par index.html
    return reponse(200, {
      succes: true,
      fiche: fiche
    });

  } catch (error) {
    console.error("Erreur génération :", error);

    return erreur(
      500,
      "Une erreur est survenue pendant la génération de la fiche."
    );
  }
};
