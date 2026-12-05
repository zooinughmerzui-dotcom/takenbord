# Takenbord thuis

Gedeeld takenbord voor twee broers: taken eerlijk verdelen, afvinken, doorgeven (max. 3 keer per week), porren, boodschappenlijst en elke ochtend een pushmelding.

## Hoe het werkt

- **App:** `index.html`, gehost met GitHub Pages. Installeer hem op Android via Chrome → ⋮ → *Toevoegen aan startscherm*.
- **Opslag en inloggen:** Firebase (gratis Spark-plan). Alleen de twee Google-accounts in de Firestore-regels hebben toegang.
- **Meldingen:** [ntfy](https://ntfy.sh). Ieder heeft een eigen geheim kanaal (te vinden in de app onder *Instellingen*). Porren, doorgeven en "ik ga" sturen direct een melding.
- **Ochtendoverzicht:** `.github/workflows/ochtend.yml` draait elk kwartier; ieder krijgt zijn overzicht op de tijd die hij in *Instellingen* kiest (standaard 07:00, ouders 08:00). Met de hand starten (*Actions → Ochtendmelding → Run workflow*) stuurt het meteen naar iedereen.

## Eenmalige instellingen

1. `firebase-config.js`: de web-config uit Firebase (Projectinstellingen → Jouw apps).
2. Firebase → Authentication → Google aan; bij *Settings → Authorized domains* `<gebruikersnaam>.github.io` toevoegen.
3. Firebase → Firestore → Rules: de inhoud van `firestore.rules` met jullie twee adressen.
4. GitHub → Settings → Secrets and variables → Actions: secret `FIREBASE_SERVICE_ACCOUNT` met de inhoud van de service-account-sleutel (Firebase → Projectinstellingen → Serviceaccounts → *Nieuwe privésleutel genereren*). Deze sleutel nooit in de repository zetten.
5. GitHub → Settings → Pages: *Deploy from a branch*, `main`, map `/ (root)`.

## Goed om te weten

- De planning (wie wat doet) staat één keer in `index.html` tussen de markeringen `/*PLAN*/` en `/*END*/`; de ochtendmelding leest diezelfde code.
- Een openbare repository zet geplande workflows na 60 dagen zonder activiteit uit. De workflow maakt daarom elke maandag een klein commit (`.github/hartslag.txt`).
- Vanaf de zomertijd (eind maart) komt de ochtendmelding een uur later, om 08:07.
