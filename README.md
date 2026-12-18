# WebConvert

**WebConvert** è un'applicazione web full-stack per la conversione universale di file video, audio, immagini, documenti e archivi, con gestione delle code in batch e monitoraggio dell'avanzamento in tempo reale.

---

## Funzionalità principali

* **Supporto multi-formato su 5 categorie:** Gestione unificata di file video, tracce audio, immagini raster, documenti strutturati e archivi compressi.
* **Motore avanzato di conversione documenti e Markdown:** Conversione dedicata verso Markdown (`.md`) a partire da PDF, DOCX, HTML, XLSX, CSV e JSON, con estrazione layout-aware basata sulle coordinate e gerarchia dei titoli, supporto alle tabelle GitHub Flavored Markdown (GFM) e normalizzazione automatica del testo.
* **Elaborazione batch flessibile:** Possibilità di applicare un formato di destinazione comune all'intero lotto o di personalizzare il formato di uscita per ciascun file in coda, con filtri rapidi per stato (`Tutti`, `In attesa`, `Completati`, `Errori`).
* **Caricamento a blocchi (Chunked Upload):** Supporto al trasferimento affidabile di file di grandi dimensioni (fino a 250 MB per file per impostazione predefinita, configurabile tramite variabile d'ambiente).
* **Avanzamento in tempo reale e controllo dei job:** Aggiornamenti live tramite Server-Sent Events (SSE), barra di avanzamento globale, possibilità di interrompere la conversione in corso e download dei risultati singolarmente o in un unico archivio ZIP.
* **Catalogo interattivo dei formati:** Sezione dedicata alla consultazione delle estensioni supportate per ciascuna categoria con selezione rapida dei file compatibili.
* **Tema chiaro e scuro persistente:** Interfaccia responsive con commutazione e salvataggio della preferenza cromatica in `localStorage`.
* **Gestione automatica dei file temporanei:** Rimozione periodica dei file caricati e convertiti dal server trascorse due ore dalla creazione.

---

## Formati supportati

| Categoria | Estensioni in ingresso | Formati di destinazione |
| :--- | :--- | :--- |
| **Video** | `.mp4`, `.mkv`, `.avi`, `.mov`, `.webm`, `.flv`, `.wmv`, `.m4v`, `.3gp`, `.ts` | `MP4`, `MKV`, `WEBM`, `MOV`, `AVI`, `GIF`, `MP3`, `WAV`, `AAC`, `FLAC`, `OGG` |
| **Audio** | `.mp3`, `.wav`, `.aac`, `.flac`, `.ogg`, `.m4a`, `.opus`, `.wma`, `.aiff` | `MP3`, `WAV`, `AAC`, `FLAC`, `OGG`, `M4A`, `OPUS` |
| **Immagini** | `.png`, `.jpg`, `.jpeg`, `.webp`, `.ico`, `.bmp`, `.tiff`, `.tif`, `.gif` | `PNG`, `JPG`, `WEBP`, `ICO`, `BMP`, `TIFF`, `GIF`, `PDF` |
| **Documenti** | `.pdf`, `.docx`, `.txt`, `.md`, `.markdown`, `.html`, `.htm`, `.xlsx`, `.csv`, `.json` | `PDF`, `DOCX`, `TXT`, `MD`, `HTML`, `XLSX`, `CSV`, `JSON` |
| **Archivi** | `.zip`, `.tar`, `.gz`, `.tgz`, `.bz2`, `.xz`, `.7z` | `ZIP`, `TAR`, `TAR.GZ` |

---

## Architettura e Tech Stack

* **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
* **Backend:** Node.js, Express 5, Multer (upload standard e a blocchi), Server-Sent Events (SSE)
* **Motori di elaborazione:**
  * **Video e Audio:** FFmpeg
  * **Immagini:** Sharp
  * **Documenti e Markdown:** `pdfjs-dist`, `@opendocsg/pdf2md`, PDFKit, `pdf-lib`, Mammoth, Turndown (con plugin GFM), Marked, ExcelJS
  * **Archivi:** AdmZip, Archiver, `tar`

---

## Requisiti e avvio in locale

### Prerequisiti

* [Node.js](https://nodejs.org/) (oppure [Bun](https://bun.sh/))
* **FFmpeg** installato e disponibile nel `PATH` di sistema per abilitare le conversioni video e audio

### Installazione ed esecuzione

```bash
# Clona il repository
git clone https://github.com/PacostaStichh/WebConvert.git
cd WebConvert

# Installa le dipendenze
npm install

# Avvia il server di sviluppo (Express + Vite middleware)
npm run dev
```

### Build e produzione

```bash
# Genera la build del frontend in dist/
npm run build

# Avvia il server in modalità produzione
npm start

# Verifica i tipi TypeScript
npm run lint
```

### Variabili d'ambiente

| Variabile | Predefinito | Descrizione |
| :--- | :--- | :--- |
| `PORT` | `3000` | Porta HTTP su cui il server resta in ascolto (`0.0.0.0`) |
| `MAX_UPLOAD_MB` | `250` | Limite massimo per file caricato in MB (valore minimo applicato: `250`) |

---

## Licenza

Distribuito sotto licenza **GPL-3.0**. Consulta il file [LICENSE](LICENSE) per i dettagli completi.
