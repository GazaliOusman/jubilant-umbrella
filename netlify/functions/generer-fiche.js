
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
      "Content-Type": "application/json",
      "Cache-Control": "no-store"
    },
    body: JSON.stringify(data)
  });

  if (event.httpMethod !== "POST") {
    return reponse(405, { error: "Méthode non autorisée." });
  }

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY;
  const OPENAI_KEY = process.env.OPENAI_API_KEY;

  if (!SUPABASE_URL || !SUPABASE_KEY || !OPENAI_KEY) {
    return reponse(500, {
      error: "Configuration serveur incomplète."
    });
  }

  try {
    // 1. Vérification du jeton utilisateur
    const authHeader =
      event.headers.authorization ||
      event.headers.Authorization ||
      "";

    const match = authHeader.match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return reponse(401, {
        error: "Authentification nécessaire."
      });
    }

    const token = match[1];

    const supabaseHeaders = {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    };

    // 2. Vérifier l'utilisateur connecté
    const authResponse = await fetch(
      `${SUPABASE_URL}/auth/v1/user`,
      { headers: supabaseHeaders }
    );

    if (!authResponse.ok) {
      return reponse(401, {
        error: "Session invalide ou expirée."
      });
    }

    const user = await authResponse.json();

    // 3. Vérifier le profil
    const profileResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?select=role&id=eq.${encodeURIComponent(user.id)}`,
      { headers: supabaseHeaders }
    );

    if (!profileResponse.ok) {
      return reponse(403, {
        error: "Impossible de vérifier le profil."
      });
    }

    const profiles = await profileResponse.json();
    const profile = profiles[0];

    if (!profile) {
      return reponse(403, {
        error: "Profil utilisateur introuvable."
      });
    }

    const isAdmin =
      String(profile.role || "").trim().toLowerCase() === "admin";

    // 4. Vérifier l'abonnement ou le ticket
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
        return reponse(403, {
          error: "Vérification de l'abonnement impossible."
        });
      }

      const abonnement = await abonnementResponse.json();

      const actif = Array.isArray(abonnement)
        ? abonnement.some(value => value === true)
        : abonnement === true;

      if (!actif) {
        return reponse(403, {
          error: "Accès refusé : aucun abonnement ou ticket actif."
        });
      }
    }

    // 5. Lire les données envoyées par index.html
    let body;

    try {
      body = JSON.parse(event.body || "{}");
    } catch {
      return reponse(400, {
        error: "Données JSON invalides."
      });
    }

    const classe = String(body.classe || "").trim();
    const matiere = String(body.matiere || "").trim();
    const lecon = String(body.lecon || "").trim();
    const programme = String(
      body.programme || "Programme officiel du Niger"
    ).trim();
    const consignes = String(body.consignes || "").trim();

    if (!matiere || !lecon) {
      return reponse(400, {
        error: "La matière et la leçon sont obligatoires."
      });
    }

    if (
      classe.length > 100 ||
      matiere.length > 150 ||
      lecon.length > 500 ||
      programme.length > 2000 ||
      consignes.length > 2000
    ) {
      return reponse(400, {
        error: "Certains champs sont trop longs."
      });
    }

    // 6. Préparer la demande pédagogique
    const structure = Object.fromEntries(
      CHAMPS.map(champ => [champ, ""])
    );

    const prompt = `
Tu es un expert en pédagogie et en enseignement au Niger.

Crée une fiche pédagogique complète, rigoureuse et adaptée
au programme scolaire nigérien.

CLASSE : ${classe || "Non précisée"}
MATIÈRE : ${matiere}
LEÇON : ${lecon}
PROGRAMME : ${programme}
CONSIGNES : ${consignes || "Aucune"}

EXIGENCES :

1. Présenter clairement la compétence visée.
2. Détailler les objectifs pédagogiques.
3. Identifier les prérequis et le matériel.
4. Séparer les activités du professeur et celles des élèves.
5. Développer l'introduction, les définitions et les explications.
6. Présenter les règles et propriétés importantes.
7. Donner des exemples concrets entièrement corrigés.
8. Proposer plusieurs exercices d'application.
9. Fournir les corrigés détaillés.
10. Rédiger une trace écrite claire et structurée.
11. Ajouter l'évaluation, les observations et la remédiation.

Les activités du professeur et des élèves doivent être
présentées séparément.

La trace écrite doit être complète, compréhensible et prête
à être copiée par les élèves.

Ne pas inventer de références officielles.
Adapter le contenu au niveau scolaire demandé.

Réponds uniquement avec un objet JSON valide ayant
exactement les 17 clés suivantes.
Chaque valeur doit être une chaîne de caractères en français.

${JSON.stringify(structure, null, 2)}
`;

    // 7. Génération avec OpenAI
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
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "Tu es un expert pédagogique du système éducatif nigérien. Tu réponds exclusivement en JSON valide."
            },
            {
              role: "user",
              content: prompt
            }
          ],
          max_tokens: 5000
        })
      }
    );

    if (!aiResponse.ok) {
      const errorData = await aiResponse.json().catch(() => ({}));
      console.error("Erreur IA :", errorData);

      return reponse(502, {
        error: "Le service de génération n'a pas répondu correctement."
      });
    }

    const result = await aiResponse.json();
    const contenu = result.choices?.[0]?.message?.content;

    if (!contenu) {
      return reponse(502, {
        error: "Aucun contenu pédagogique reçu."
      });
    }

    const parsed = JSON.parse(contenu);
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

    return reponse(200, { fiche });

  } catch (error) {
    console.error("Erreur génération fiche :", error);

    return reponse(500, {
      error: "Une erreur est survenue pendant la génération."
    });
  }
};
