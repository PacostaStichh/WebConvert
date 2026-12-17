# 🌐 WebConvert

**WebConvert** è la versione web di [**OmniConvert**](https://github.com/PacostaStichh/OmniConvert): lo stesso convertitore universale di file, portato direttamente nel browser senza bisogno di installare nulla.

Tutte le conversioni avvengono **interamente lato client** nel tuo browser — nessun file viene caricato su server esterni, garantendo velocità e privacy.

---

## ✨ Funzionalità principali

* **100% Client-Side & Privato:** I file vengono elaborati direttamente sul tuo dispositivo tramite WebAssembly e librerie JavaScript, senza backend né upload su server.
* **Zero installazione:** Funziona su qualsiasi dispositivo (PC, Mac, smartphone, tablet) con un browser moderno.
* **Drag & Drop + Batch Processing:** Trascina uno o più file per convertirli in pochi clic.
* **Interfaccia moderna:** UI dark e responsive pensata per essere rapida e intuitiva, in linea con lo stile di OmniConvert.
* **Multi-formato:** Supporto per conversioni rapide tra i formati più comuni di immagini, audio, video e documenti.

---

## 🛠️ Tech Stack

* **Frontend:** React + TypeScript
* **Build Tool:** Vite
* **Elaborazione file:** WebAssembly / librerie JS client-side

---

## 🚀 Avvio in locale

Assicurati di avere [Node.js](https://nodejs.org/) installato, poi esegui:

```bash
# Clona la repository
git clone [https://github.com/PacostaStichh/WebConvert.git](https://github.com/PacostaStichh/WebConvert.git)
cd WebConvert

# Installa le dipendenze
npm install

# Avvia il server di sviluppo
npm run dev
```

Per creare la build di produzione:

```bash
npm run build
```

---

## 🔄 WebConvert vs OmniConvert

| Caratteristica | 🌐 WebConvert | 💻 [OmniConvert](https://github.com/PacostaStichh/OmniConvert) |
| :--- | :--- | :--- |
| **Piattaforma** | Qualsiasi browser (Web) | Windows 11 (`.exe`) & Android (`.apk`) |
| **Installazione** | Nessuna | App standalone / APK |
| **Elaborazione** | Client-side nel browser | 100% offline nativo (FFmpeg, Pillow, ecc.) |
| **Ideale per** | Conversioni rapide ovunque ti trovi | File pesanti e uso intensivo offline |

---

## 📄 Licenza

Distribuito sotto licenza **GPL-3.0**. Consulta il file `LICENSE` per maggiori dettagli.
