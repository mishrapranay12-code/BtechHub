// =============================================================================
// SINGLE-FILE VERSION (for previews such as the Claude artifact viewer, CodeSandbox, etc.)
// Works without Vite and without any extra package. It runs in DEMO mode: no login, uploads
// stay in the browser tab, and the Study buddy answers from the syllabus data. PDFs open with
// the Open / Save buttons. For the real app (login, Firebase, AI, PDF reader) use the project
// in last-moment-study.zip.
// =============================================================================
import React, { useState, useRef, useEffect } from "react";
// Optional libraries are loaded on demand; if they are missing the app simply keeps working in demo mode.
const dyn = (spec) => import(/* @vite-ignore */ spec);

// ---------------------------------------------------------------------------
// SETTINGS. Normally you put your values in a .env file (copy .env.example to .env) and
// src/main.jsx hands them to the app. If you run this file somewhere else (CodeSandbox,
// Create React App, a preview, anything that is not Vite), paste the values into
// LOCAL_SETTINGS below instead. Until the Firebase values are filled in, the app runs in
// local demo mode (no login wall, uploads stay in this browser tab).
// This file avoids Vite-only syntax, so it loads in any bundler.
// ---------------------------------------------------------------------------
const LOCAL_SETTINGS = {
  VITE_FIREBASE_API_KEY: "",
  VITE_FIREBASE_AUTH_DOMAIN: "",
  VITE_FIREBASE_PROJECT_ID: "",
  VITE_FIREBASE_STORAGE_BUCKET: "",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "",
  VITE_FIREBASE_APP_ID: "",
  VITE_AI_ENDPOINT: "",
  VITE_TELEGRAM_URL: "",
  VITE_APPCHECK_SITE_KEY: "",
  VITE_ENABLE_PHONE_LOGIN: "",
};
const WINDOW_ENV = typeof window !== "undefined" && window.__LMS_ENV__ ? window.__LMS_ENV__ : {};
const ENV = {};
Object.keys(LOCAL_SETTINGS).forEach((k) => { ENV[k] = WINDOW_ENV[k] || LOCAL_SETTINGS[k] || ""; });

const firebaseConfig = {
  apiKey: ENV.VITE_FIREBASE_API_KEY || "",
  authDomain: ENV.VITE_FIREBASE_AUTH_DOMAIN || "",
  projectId: ENV.VITE_FIREBASE_PROJECT_ID || "",
  storageBucket: ENV.VITE_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: ENV.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: ENV.VITE_FIREBASE_APP_ID || "",
};

const FIREBASE_ENABLED = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

// Phone OTP login only sends real SMS on Firebase's paid Blaze plan, so it is off by default.
const ENABLE_PHONE_LOGIN = ENV.VITE_ENABLE_PHONE_LOGIN === "true";

// Optional protection against bots abusing your Firebase (reCAPTCHA v3 site key from App Check).
const APPCHECK_SITE_KEY = ENV.VITE_APPCHECK_SITE_KEY || "";

// Study assistant backend URL (the Cloud Function in the "functions" folder). Never put an
// AI API key in the app: anyone can read it. While empty, the assistant only points to
// subjects and topics from the syllabus.
const AI_ENDPOINT = ENV.VITE_AI_ENDPOINT || "";

const TELEGRAM_URL = ENV.VITE_TELEGRAM_URL || "https://t.me/lastmomentstudy";

let _firebasePromise = null;
function getFirebase() {
  if (!FIREBASE_ENABLED) return Promise.resolve(null);
  if (!_firebasePromise) {
    _firebasePromise = Promise.all([
      dyn("firebase/app"),
      dyn("firebase/firestore"),
      dyn("firebase/storage"),
      dyn("firebase/auth"),
    ])
      .then(async ([appMod, fs, st, au]) => {
        const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(firebaseConfig);
        if (APPCHECK_SITE_KEY) {
          try {
            const ac = await dyn("firebase/app-check");
            ac.initializeAppCheck(app, { provider: new ac.ReCaptchaV3Provider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
          } catch (e) { /* App Check is optional */ }
        }
        const authInst = au.getAuth(app);
        // Keep the user signed in on this phone until they tap Sign out.
        try { await au.setPersistence(authInst, au.browserLocalPersistence); } catch (e) { /* falls back to default */ }
        return {
          db: fs.getFirestore(app),
          storage: st.getStorage(app),
          auth: authInst,
          doc: fs.doc,
          setDoc: fs.setDoc,
          deleteDoc: fs.deleteDoc,
          collection: fs.collection,
          addDoc: fs.addDoc,
          getDocs: fs.getDocs,
          query: fs.query,
          where: fs.where,
          serverTimestamp: fs.serverTimestamp,
          storageRef: st.ref,
          uploadBytesResumable: st.uploadBytesResumable,
          deleteObject: st.deleteObject,
          deleteUser: au.deleteUser,
          getDownloadURL: st.getDownloadURL,
          GoogleAuthProvider: au.GoogleAuthProvider,
          signInWithPopup: au.signInWithPopup,
          signInWithRedirect: au.signInWithRedirect,
          createUserWithEmailAndPassword: au.createUserWithEmailAndPassword,
          signInWithEmailAndPassword: au.signInWithEmailAndPassword,
          sendPasswordResetEmail: au.sendPasswordResetEmail,
          signOut: au.signOut,
          onAuthStateChanged: au.onAuthStateChanged,
          RecaptchaVerifier: au.RecaptchaVerifier,
          signInWithPhoneNumber: au.signInWithPhoneNumber,
        };
      })
      .catch((e) => {
        _firebasePromise = null; // allow a retry on the next call
        throw e;
      });
  }
  return _firebasePromise;
}

// Security rules and CORS settings live in firestore.rules, storage.rules and cors.json (see README.md).

const FILE_EXT = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  csv: "text/csv",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  zip: "application/zip",
};
const FILE_ACCEPT = Object.keys(FILE_EXT).map((e) => "." + e).join(",");
function extOf(name) {
  const m = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : "";
}
function fileNameFromUrl(url) {
  try { return decodeURIComponent(String(url).split("?")[0]).split("/").pop(); } catch (e) { return ""; }
}
function isFileUrl(url) { return !!FILE_EXT[extOf(fileNameFromUrl(url))]; }
function isMessengerUrl(url) { return /^https?:\/\/(t\.me|telegram\.|wa\.me|chat\.whatsapp\.com)/i.test(String(url || "")); }
function mimeFromName(name) { return FILE_EXT[extOf(name)] || "application/octet-stream"; }
function fileAllowed(f) { return !!FILE_EXT[extOf(f.name)]; }
function kindOf(mime) {
  if (!mime) return "other";
  if (mime === "application/pdf") return "pdf";
  if (mime.indexOf("image/") === 0) return "image";
  if (mime === "text/plain" || mime === "text/csv") return "text";
  return "other";
}

// Downloaded notes are kept on the phone (browser cache) so they open instantly next time.
async function readCachedFile(url) {
  try {
    if (typeof caches === "undefined") return null;
    const c = await caches.open("lms-notes-v1");
    const r = await c.match(url);
    return r ? await r.blob() : null;
  } catch (e) { return null; }
}
async function writeCachedFile(url, blob, mime) {
  try {
    if (typeof caches === "undefined") return;
    const c = await caches.open("lms-notes-v1");
    await c.put(url, new Response(blob, { headers: { "Content-Type": mime } }));
  } catch (e) { /* blob: urls and private mode can't be cached */ }
}

function authMsg(e) {
  const map = {
    "auth/invalid-credential": "Email or password is wrong.",
    "auth/wrong-password": "Email or password is wrong.",
    "auth/user-not-found": "No account with this email. Try Sign Up.",
    "auth/email-already-in-use": "This email already has an account. Try Sign In.",
    "auth/weak-password": "Password must be at least 6 characters.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/popup-closed-by-user": "Sign-in was cancelled.",
    "auth/too-many-requests": "Too many attempts. Wait a bit and try again.",
    "auth/invalid-phone-number": "Enter the phone number with country code, like +919876543210.",
    "auth/invalid-verification-code": "That OTP is wrong.",
    "auth/code-expired": "That OTP expired. Request a new one.",
    "auth/network-request-failed": "No internet connection.",
    "auth/unauthorized-domain": "This website's domain isn't allowed yet. Add it in Firebase → Authentication → Settings → Authorized domains.",
  };
  return map[e && e.code] || "Something went wrong. Please try again.";
}

// ---------------------------------------------------------------------------
// DATA
// ---------------------------------------------------------------------------

const UNIVERSITIES = [
  { id: "rgpv", name: "RGPV Bhopal", full: "Rajiv Gandhi Proudyogiki Vishwavidyalaya", city: "Bhopal, Madhya Pradesh", estd: 1998, type: "Govt", branches: ["CSE", "IT", "Mechanical", "Civil", "Electrical"], pyqSource: "https://www.rgpvonline.com/" },
  { id: "aktu", name: "AKTU Lucknow", full: "Dr. A.P.J. Abdul Kalam Technical University", city: "Lucknow, Uttar Pradesh", estd: 2000, type: "Govt", branches: ["CSE", "IT", "ECE", "Mechanical"], pyqSource: "https://aktu.ac.in/old-question-paper.html" },
  { id: "amity", name: "Amity University", full: "Amity University Noida", city: "Noida, Uttar Pradesh", estd: 2005, type: "Private", branches: ["CSE", "IT", "Biotech", "Mechanical"], pyqSource: "https://www.google.com/search?q=Amity+University+previous+year+question+papers+pdf" },
  { id: "cu", name: "Chandigarh University", full: "Chandigarh University", city: "Mohali, Punjab", estd: 2012, type: "Private", branches: ["CSE", "AIML", "ECE", "Civil"], pyqSource: "https://www.google.com/search?q=Chandigarh+University+previous+year+question+papers+pdf" },
];

const TYPE_COLOR = { Govt: "var(--blue)", Private: "var(--amber)", Deemed: "var(--violet)" };

const IIT_GROUP = [
  { id: "iitb", name: "IIT Bombay", full: "Indian Institute of Technology Bombay", city: "Mumbai, Maharashtra", estd: 1958, type: "Govt", nirf: 3, branches: ["CSE", "Mechanical", "Electrical", "Civil"], pyqSource: "https://www.google.com/search?q=IIT+Bombay+previous+year+question+papers+pdf" },
  { id: "iitd", name: "IIT Delhi", full: "Indian Institute of Technology Delhi", city: "New Delhi", estd: 1961, type: "Govt", nirf: 2, branches: ["CSE", "ECE", "Chemical", "Textile"], pyqSource: "https://www.google.com/search?q=IIT+Delhi+previous+year+question+papers+pdf" },
  { id: "iitm", name: "IIT Madras", full: "Indian Institute of Technology Madras", city: "Chennai, Tamil Nadu", estd: 1959, type: "Govt", nirf: 1, branches: ["CSE", "Mechanical", "Aerospace", "Civil"], pyqSource: "https://www.google.com/search?q=IIT+Madras+previous+year+question+papers+pdf" },
  { id: "iitk", name: "IIT Kanpur", full: "Indian Institute of Technology Kanpur", city: "Kanpur, Uttar Pradesh", estd: 1959, type: "Govt", nirf: 4, branches: ["CSE", "Mechanical", "Electrical", "Aerospace"], pyqSource: "https://www.google.com/search?q=IIT+Kanpur+previous+year+question+papers+pdf" },
  { id: "iitkgp", name: "IIT Kharagpur", full: "Indian Institute of Technology Kharagpur", city: "Kharagpur, West Bengal", estd: 1951, type: "Govt", nirf: 6, branches: ["CSE", "Mechanical", "Civil", "Mining"], pyqSource: "https://www.google.com/search?q=IIT+Kharagpur+previous+year+question+papers+pdf" },
  { id: "iitr", name: "IIT Roorkee", full: "Indian Institute of Technology Roorkee", city: "Roorkee, Uttarakhand", estd: 1847, type: "Govt", nirf: 7, branches: ["CSE", "Civil", "Electrical", "Mechanical"], pyqSource: "https://www.google.com/search?q=IIT+Roorkee+previous+year+question+papers+pdf" },
  { id: "iitg", name: "IIT Guwahati", full: "Indian Institute of Technology Guwahati", city: "Guwahati, Assam", estd: 1994, type: "Govt", nirf: 8, branches: ["CSE", "ECE", "Mechanical", "Civil"], pyqSource: "https://www.google.com/search?q=IIT+Guwahati+previous+year+question+papers+pdf" },
  { id: "iith", name: "IIT Hyderabad", full: "Indian Institute of Technology Hyderabad", city: "Hyderabad, Telangana", estd: 2008, type: "Govt", nirf: 9, branches: ["CSE", "ECE", "Mechanical", "Civil"], pyqSource: "https://www.google.com/search?q=IIT+Hyderabad+previous+year+question+papers+pdf" },
  { id: "iitbhu", name: "IIT (BHU) Varanasi", full: "Indian Institute of Technology (BHU) Varanasi", city: "Varanasi, Uttar Pradesh", estd: 1919, type: "Govt", nirf: 12, branches: ["CSE", "Electrical", "Mechanical", "Metallurgy"], pyqSource: "https://www.google.com/search?q=IIT+BHU+previous+year+question+papers+pdf" },
];

const IIT_IDS = IIT_GROUP.map((u) => u.id);
const IIT_TILE = {
  id: "iit-group",
  name: "IIT (All Campuses)",
  full: "Indian Institutes of Technology",
  city: "Multiple Cities, India",
  type: "Govt",
  isGroup: true,
  memberCount: IIT_IDS.length,
  branches: [],
};

const ALL_COLLEGES = [...UNIVERSITIES, ...IIT_GROUP];

const YEARS_DATA = [
  {
    year: 1,
    label: "1st Year",
    semesters: [
      { sem: 1, label: "Semester 1", subjects: ["Engineering Chemistry", "Mathematics-I", "English for Communication", "Basic Electrical & Electronics Engineering", "Engineering Graphics", "Manufacturing Practices"] },
      { sem: 2, label: "Semester 2", subjects: ["Engineering Physics", "Mathematics-II", "Basic Mechanical Engineering", "Basic Civil Engineering & Mechanics", "Basic Computer Engineering", "Language Lab & Seminars"] },
    ],
  },
  {
    year: 2,
    label: "2nd Year",
    semesters: [
      { sem: 3, label: "Semester 3", subjects: ["Data Structures & Algorithms", "Digital Logic Design", "Discrete Mathematics"] },
      { sem: 4, label: "Semester 4", subjects: ["Object Oriented Programming", "Computer Organization", "Electronic Devices & Circuits"] },
    ],
  },
  {
    year: 3,
    label: "3rd Year",
    semesters: [
      { sem: 5, label: "Semester 5", subjects: ["Operating Systems", "Design & Analysis of Algorithms", "Theory of Computation"] },
      { sem: 6, label: "Semester 6", subjects: ["Database Management Systems", "Computer Networks", "Software Engineering"] },
    ],
  },
  {
    year: 4,
    label: "4th Year",
    semesters: [
      { sem: 7, label: "Semester 7", subjects: ["Machine Learning", "Compiler Design", "Major Project"] },
      { sem: 8, label: "Semester 8", subjects: ["Cloud Computing", "Cyber Security", "Open Elective"] },
    ],
  },
];

function getSemester(year, sem) {
  const y = YEARS_DATA.find((y) => y.year === year);
  return y.semesters.find((s) => s.sem === sem) || y.semesters[0];
}

// Last five exam years, always counted from today (2026 shows 2026, 2025, 2024, 2023, 2022).
function pyqYears() {
  const y = new Date().getFullYear();
  return [y, y - 1, y - 2, y - 3, y - 4];
}

// Optional: question papers YOU host. Paste a DIRECT file link (for example a Firebase
// Storage download URL ending in .pdf). It shows inside that subject's PYQ tab and opens
// in the app. Students can also upload papers from the app (Upload → Question paper).
// Example: { subject: "Data Structure", year: 2024, session: "December", url: "https://..." }
const PYQ_PAPERS = [];

const UNIT_TOPICS = {
  "Engineering Chemistry": ["Water — Analysis & Treatment", "Boiler Problems & Softening Methods", "Lubricants & Lubrication", "Polymers & Polymerization", "Phase Equilibrium, Corrosion & Spectroscopy"],
  "Mathematics-I": ["Calculus & Mean Value Theorems", "Definite Integrals, Beta & Gamma Functions", "Sequences & Series", "Vector Spaces", "Matrices & Eigenvalues"],
  "English for Communication": ["Common Errors in Writing", "Vocabulary & Comprehension", "Communication Fundamentals", "Writing & Report Skills", "Business Correspondence"],
  "Basic Electrical & Electronics Engineering": ["D.C. Circuits", "1-Phase & 3-Phase A.C. Circuits", "Magnetic Circuits & Transformers", "Electrical Machines", "Basic Electronics & Logic Gates"],
  "Engineering Graphics": ["Orthographic Projections", "Projection of Solids", "Sections of Solids", "Isometric Projections", "Computer-Aided Drafting"],
  "Manufacturing Practices": ["Manufacturing Methods Overview", "Machine Shop & Fitting", "Carpentry & Electrical Shop", "Welding & Casting", "Smithy & Plastic Moulding"],
  "Engineering Physics": ["Quantum Mechanics & Schrödinger Equation", "Wave Optics", "Introduction to Solids", "Lasers & Fiber Optics", "Electrostatics & Maxwell's Equations"],
  "Mathematics-II": ["Ordinary Differential Equations I", "Ordinary Differential Equations II", "Partial Differential Equations", "Functions of Complex Variables", "Vector Calculus"],
  "Basic Mechanical Engineering": ["Engineering Materials", "Measurement & Production Engineering", "Fluids", "Thermodynamics & Steam Engineering", "Reciprocating Machines"],
  "Basic Civil Engineering & Mechanics": ["Building Materials & Construction", "Surveying & Positioning", "Mapping & Sensing", "Forces & Equilibrium", "Centre of Gravity & Moment of Inertia"],
  "Basic Computer Engineering": ["Computer Fundamentals & Operating Systems", "Algorithms & Programming (C++ Basics)", "OOP Concepts & Data Structures", "Computer Networking & Security", "DBMS & Cloud Computing"],
  "Language Lab & Seminars": ["General / Not Unit-based"],
  "Data Structures & Algorithms": ["Arrays & Linked Lists", "Stacks & Queues", "Trees & Binary Search Trees", "Graphs & Traversals", "Sorting & Searching"],
  "Digital Logic Design": ["Number Systems & Boolean Algebra", "Combinational Circuits", "Sequential Circuits", "Counters & Registers", "Memory & Programmable Logic"],
  "Discrete Mathematics": ["Set Theory & Relations", "Propositional Logic", "Combinatorics", "Graph Theory", "Group Theory & Algebraic Structures"],
  "Object Oriented Programming": ["Classes & Objects", "Inheritance & Polymorphism", "Abstraction & Encapsulation", "Exception Handling", "Templates / Generics & File I/O"],
  "Computer Organization": ["Basic Computer Architecture", "Instruction Set & Addressing Modes", "CPU Control Unit Design", "Memory Organization", "I/O Organization & Pipelining"],
  "Electronic Devices & Circuits": ["Semiconductor Diodes", "Bipolar Junction Transistors", "Field Effect Transistors", "Amplifiers & Feedback", "Oscillators"],
  "Operating Systems": ["Process Management", "CPU Scheduling", "Process Synchronization & Deadlocks", "Memory Management & Paging", "File Systems & I/O Management"],
  "Design & Analysis of Algorithms": ["Asymptotic Analysis & Recurrences", "Divide & Conquer", "Greedy Algorithms", "Dynamic Programming", "NP-Completeness"],
  "Theory of Computation": ["Finite Automata & Regular Languages", "Context-Free Grammars & PDA", "Turing Machines", "Decidability", "Computational Complexity"],
  "Database Management Systems": ["ER Model & Relational Model", "SQL & Relational Algebra", "Normalization", "Transactions & Concurrency Control", "Indexing & File Organization"],
  "Computer Networks": ["Network Models (OSI/TCP-IP)", "Data Link Layer", "Network Layer & Routing", "Transport Layer", "Application Layer Protocols"],
  "Software Engineering": ["SDLC Models", "Requirements Engineering", "Software Design & Architecture", "Testing Strategies", "Project Management & Agile"],
  "Machine Learning": ["Introduction & Linear Regression", "Classification Algorithms", "Neural Networks Basics", "Unsupervised Learning & Clustering", "Model Evaluation & Ensemble Methods"],
  "Compiler Design": ["Lexical Analysis", "Syntax Analysis & Parsing", "Semantic Analysis", "Intermediate Code Generation", "Code Optimization & Generation"],
  "Major Project": ["General / Not Unit-based"],
  "Cloud Computing": ["Cloud Fundamentals & Models", "Virtualization", "Cloud Service Models (IaaS/PaaS/SaaS)", "Cloud Security", "Containers & Orchestration"],
  "Cyber Security": ["Security Fundamentals & Cryptography", "Network Security", "Web & Application Security", "Malware & Threats", "Security Policies & Ethical Hacking"],
  "Open Elective": ["General / Not Unit-based"],
};

// Real RGPV B.Tech 1st Year syllabus, extracted from the official RGPV scheme document
// (New Scheme as per AICTE Flexible Curricula, w.e.f. July 2022). Only Semesters I & II
// are covered by the source document. Group A branches (CS, IT, EE, etc.) take Chemistry
// in Sem 1 & Physics in Sem 2; Group B branches (AD, CE, EC, ME, etc.) take it the other
// way round — noted in the caption.
const RGPV_SYLLABUS = [
  {
    semester: 1,
    subjects: [
      { code: "BT101", name: "Engineering Chemistry", scheme: "3L-0T-2P", credits: 4 },
      { code: "BT102", name: "Mathematics-I", scheme: "3L-1T-0P", credits: 4 },
      { code: "BT103", name: "English for Communication", scheme: "3L-0T-2P", credits: 4 },
      { code: "BT104", name: "Basic Electrical & Electronics Engineering", scheme: "2L-0T-2P", credits: 3 },
      { code: "BT105", name: "Engineering Graphics", scheme: "2L-0T-2P", credits: 3 },
      { code: "BT106", name: "Manufacturing Practices", scheme: "0L-0T-2P", credits: 1 },
      { code: "BT107", name: "Internship-I (60 Hrs, evaluated in Sem III)", scheme: "DLC-1", credits: 0 },
      { code: "BT108", name: "Swachh Bharat Summer Internship / Unnat Bharat Abhiyan", scheme: "DLC-2", credits: 2 },
    ],
  },
  {
    semester: 2,
    subjects: [
      { code: "BT201", name: "Engineering Physics", scheme: "2L-1T-2P", credits: 4 },
      { code: "BT202", name: "Mathematics-II", scheme: "3L-1T-0P", credits: 4 },
      { code: "BT203", name: "Basic Mechanical Engineering", scheme: "3L-0T-2P", credits: 4 },
      { code: "BT204", name: "Basic Civil Engineering & Mechanics", scheme: "3L-0T-2P", credits: 4 },
      { code: "BT205", name: "Basic Computer Engineering", scheme: "3L-0T-2P", credits: 4 },
      { code: "BT206", name: "Language Lab & Seminars", scheme: "0L-0T-2P", credits: 1 },
      { code: "BT107", name: "Internship-I (carried forward, evaluated in Sem III)", scheme: "DLC-1", credits: 0 },
    ],
  },
];

// Real, verified topic-wise notes sources — checked by web search rather than guessed.
// Subjects not listed here fall back to a live Google search (still real, never a dead link).
const NOTES_SOURCES = {
  "Data Structures & Algorithms": "https://www.geeksforgeeks.org/data-structures/",
  "Object Oriented Programming": "https://www.geeksforgeeks.org/interview-prep/object-oriented-programming-oop-tutorial/",
  "Operating Systems": "https://www.geeksforgeeks.org/operating-systems/operating-systems/",
  "Database Management Systems": "https://www.geeksforgeeks.org/dbms/dbms/",
  "Computer Networks": "https://www.geeksforgeeks.org/computer-networks/computer-network-tutorials/",
  "Software Engineering": "https://www.geeksforgeeks.org/software-engineering/software-engineering/",
  "Compiler Design": "https://www.geeksforgeeks.org/compiler-design/compiler-design-tutorials/",
};

function notesLinkFor(subject) {
  return NOTES_SOURCES[subject] || `https://www.google.com/search?q=${encodeURIComponent(subject + " notes pdf")}`;
}

// Curated notes (all free) that apply to a subject+topic across EVERY university (not tied to
// one college's uploads). Add a "url" once the PDF is hosted somewhere reachable from the
// live site (Firebase Storage, Google Drive share link, etc.) — this repo can't serve raw
// files itself once deployed, so the placeholder below must be swapped for a real link.
const GLOBAL_NOTES = {
  "Engineering Graphics": [
    {
      topic: "Computer-Aided Drafting",
      title: "Engineering Graphics — CAD Theory (63-page notes)",
      desc: "Editing & drawing commands, transformations, layering, zoom, coordinate entry, UCS, plotting, viewports, 3D modeling, visualization, BIM, dialog boxes — full theory with diagrams.",
      // Paste a DIRECT file link here (Firebase Storage download URL ending in .pdf, etc.).
      // It then downloads and opens inside the app. While this is empty the card stays hidden,
      // so it never sends students to Telegram or any other page.
      url: "",
    },
  ],
};

const TEST_SERIES_LINKS = [
  { name: "GATE Free Test Series", platform: "GeeksforGeeks", subject: "CSE core subjects — full-length & subject-wise", url: "https://www.geeksforgeeks.org/gate/gate-2025-online-test-series-free/" },
  { name: "GATE CSE Test Series", platform: "Testbook", subject: "129 tests — chapter, subject & full tests", url: "https://testbook.com/gate-cs/test-series" },
  { name: "GATE Practice Mock Tests", platform: "NPTEL (Official)", subject: "All GATE branches — registered learners", url: "https://gate.nptel.ac.in/exam.html" },
  { name: "Topic-wise Mock Tests", platform: "PracticePaper.in", subject: "DSA, OS, DBMS, CN & more — topic-wise", url: "https://practicepaper.in/" },
  { name: "GATE CSE Full Mocks", platform: "GO Classes", subject: "17 full-length tests + weekly quizzes", url: "https://www.goclasses.in/s/pages/gate-cse-test-series" },
  { name: "Subject-wise Mock Kit", platform: "Adda247", subject: "CSE, ECE, Mechanical, Civil", url: "https://www.adda247.com/gate-and-ese/mock-tests-kit" },
];


// ---------------------------------------------------------------------------
// RGPV B.Tech scheme (AICTE Flexible Curricula), semester 3 to 8, by branch.
// Sources: RGPV official scheme/syllabus PDFs on rgpv.ac.in where available
// (CSE-DS 6th/7th/8th, CSE 5th/7th, AIML 4th) and public RGPV subject lists
// (campusprep.in, career-shiksha.com) for the rest. Semesters 1 and 2 are common.
// Tags: D = departmental elective, O = open elective, L = lab / practical.
// ---------------------------------------------------------------------------
const RGPV_BRANCHES = [
  { id: "cse", label: "CSE", full: "Computer Science & Engineering" },
  { id: "aiml", label: "CSE-AIML", full: "CSE (Artificial Intelligence & Machine Learning)" },
  { id: "cd", label: "CSE-DS", full: "CSE (Data Science)" },
  { id: "ad", label: "AI & DS", full: "Artificial Intelligence & Data Science" },
  { id: "ec", label: "EC", full: "Electronics & Communication" },
  { id: "ex", label: "EX", full: "Electrical & Electronics" },
  { id: "it", label: "IT", full: "Information Technology" },
];

const RGPV_SCHEME = {
  cse: {
    3: "ES-301 Energy & Environmental Engineering;CS-302 Discrete Structure;CS-303 Data Structure;CS-304 Digital Systems;CS-305 Object Oriented Programming & Methodology;CS-306 Computer Workshop ~L",
    4: "BT-401 Mathematics-III;CS-402 Analysis & Design of Algorithm;CS-403 Software Engineering;CS-404 Computer Organization & Architecture;CS-405 Operating Systems;CS-406 Programming Practices ~L",
    5: "CS-501 Theory of Computation;CS-502 Database Management Systems;CS-503 (A) Data Analytics ~D;CS-503 (B) Pattern Recognition ~D;CS-503 (C) Cyber Security ~D;CS-504 (A) Internet and Web Technology ~O;CS-504 (B) Object Oriented Programming ~O;CS-504 (C) Introduction to Database Management Systems ~O;CS-505 Linux Lab ~L;CS-506 Python ~L",
    6: "CS-601 Machine Learning;CS-602 Computer Networks;CS-603 (A) Advanced Computer Architecture ~D;CS-603 (B) Computer Graphics & Visualization ~D;CS-603 (C) Compiler Design ~D;CS-604 (A) Knowledge Management ~O;CS-604 (B) Project Management ~O;CS-604 (C) Rural Technology & Community Development ~O;CS-605 Data Analytics Lab ~L;CS-606 Skill Development Lab ~L",
    7: "CS-701 Software Architectures;CS-702 (A) Computational Intelligence ~D;CS-702 (B) Deep & Reinforcement Learning ~D;CS-702 (C) Wireless & Mobile Computing ~D;CS-702 (D) Big Data ~D;CS-703 (A) Cryptography & Information Security ~O;CS-703 (B) Data Mining and Warehousing ~O;CS-703 (C) Agile Software Development ~O;CS-703 (D) Disaster Management ~O",
    8: "CS-801 Internet of Things;CS-802 (A) Block Chain Technologies ~D;CS-802 (B) Cloud Computing ~D;CS-802 (C) High Performance Computing ~D;CS-802 (D) Object Oriented Software Engineering ~D;CS-803 (A) Image Processing and Computer Vision ~O;CS-803 (B) Game Theory with Engineering Applications ~O;CS-803 (C) Internet of Things ~O;CS-803 (D) Managing Innovation and Entrepreneurship ~O",
  },
  aiml: {
    3: "AL-301 Technical Communication;AL-302 Introduction to Probability and Statistics;AL-303 Data Structures;AL-304 Artificial Intelligence;AL-305 Object Oriented Programming & Methodology;AL-306 Computer Workshop / Introduction to Python-I ~L",
    4: "BT-401 Energy & Environmental Engineering;AL-401 Introduction to Discrete Structure & Linear Algebra;AL-402 Analysis & Design of Algorithms;AL-403 Software Engineering;AL-404 Computer Organization & Architecture;AL-405 Machine Learning;AL-406 Java Lab ~L",
    5: "AL-501 Operating Systems;AL-502 Database Management Systems;AL-503 (A) Information Retrieval ~D;AL-503 (B) Deep Learning ~D;AL-503 (C) Optimization Techniques in Machine Learning ~D;AL-504 (A) AI in Health Care ~O;AL-504 (B) Natural Language Processing ~O;AL-504 (C) Computational Intelligence ~O",
    6: "AL-601 Theory of Computation;AL-602 Computer Networks;AL-603 (A) Image and Video Processing ~D;AL-603 (B) Data and Visual Analytics ~D;AL-603 (C) Pattern Recognition ~D;AL-604 (A) Cloud Computing ~O;AL-604 (B) Information Security & Management ~O;AL-604 (C) Intelligent Systems for Robotics ~O",
    7: "AL-701 Computer Vision;AL-702 (A) AI in Gaming ~D;AL-702 (B) Advance Machine Learning ~D;AL-702 (C) Predictive Analytics ~D;AL-702 (D) Machine Learning for Data Science ~D;AL-703 (A) Compiler Design ~O;AL-703 (B) Augmented and Virtual Reality ~O;AL-703 (C) Agile Software Development ~O;AL-703 (D) Internet and Web Technology ~O;AL-705 Skill Development Lab ~L",
    8: "AL-801 Business Intelligence;AL-802 (A) Block Chain Technologies ~D;AL-802 (B) High Performance Computing ~D;AL-802 (C) Big Data Analytics ~D;AL-802 (D) Quantum Computing ~D;AL-803 (A) Introduction to IoT ~O;AL-803 (B) Bio Informatics ~O;AL-803 (C) Managing Innovation and Entrepreneurship ~O;AL-804 (D) Human Computer Interaction ~O",
  },
  cd: {
    3: "CD-301 Technical Communication;CD-302 Introduction to Probability and Statistics;CD-303 Data Structures;CD-304 Database Management Systems;CD-305 Object Oriented Programming & Methodology;CD-306 Computer Workshop / Introduction to Python-I ~L",
    4: "BT-401 Energy & Environmental Engineering;CD-401 Introduction to Discrete Structure & Linear Algebra;CD-402 Analysis & Design of Algorithms;CD-403 Software Engineering;CD-404 Introduction to Data Science;CD-405 Operating Systems;CD-406 Python for Data Science ~L",
    5: "CD-501 Theory of Computation;CD-502 Machine Learning;CD-503 (A) Data Mining & Warehousing ~D;CD-503 (B) Pattern Recognition ~D;CD-503 (C) Introduction to Toolkits for Data Science ~D;CD-504 (A) Computer Graphics & Visualization ~O;CD-504 (B) Data Compression ~O;CD-504 (C) Computer Organization & Architecture ~O",
    6: "CD-601 Deep Learning;CD-602 Computer Networks;CD-603 (A) Big Data Analytics ~D;CD-603 (B) Data Acquisition ~D;CD-603 (C) Advanced Database Management System ~D;CD-604 (A) Information Extraction and Retrieval ~O;CD-604 (B) Agile Software Development ~O;CD-604 (C) Natural Language Processing ~O",
    7: "CD-701 Data Engineering;CD-702 (A) Data Analytics & Visualization ~D;CD-702 (B) Wireless and Mobile Computing ~D;CD-702 (C) Cloud Computing ~D;CD-703 (A) Cryptography & Information Security ~O;CD-703 (B) Intelligent Systems for Robotics ~O;CD-703 (C) Computer Vision ~O;CD-703 (D) Data Mining and Warehousing ~O;CD-704 (A) Advanced Statistics for Data Science ~O",
    8: "CD-801 Compiler Design;CD-802 (A) Reinforcement Learning ~D;CD-802 (B) Project Management ~D;CD-802 (C) Computational Statistics ~D;CD-802 (D) Machine Learning for Data Science ~D;CD-803 (A) Block Chain Technologies ~O;CD-803 (B) Time-Series Analysis ~O;CD-803 (C) Internet of Things ~O;CD-803 (D) Quantum Computing ~O",
  },
  ad: {
    3: "AD-301 Technical Communication;AD-302 Probability and Statistics for Data Science;AD-303 Data Structures;AD-304 Artificial Intelligence;AD-305 Object Oriented Programming & Methodology;AD-306 Computer Workshop / Introduction to Python-I ~L",
    4: "BT-401 Mathematics-III;AD-402 Database Management System;AD-403 Software Engineering with Agile Methodology;AD-404 Data Science;AD-405 Operating Systems",
    5: "AD-501 Theory of Computation;AD-502 Machine Learning;AD-503 (A) Internet and Web Technology ~D;AD-503 (B) Computer Graphics & Multimedia ~D;AD-503 (C) Computer Organization & Architecture ~D;AD-504 (A) Management Information System ~O;AD-504 (B) Game Theory with Engineering Applications ~O;AD-504 (C) Operations Research ~O;AD-506 Linux Lab ~L",
    6: "AD-601 Deep Learning;AD-602 Computer Networks;AD-603 (A) Data Mining and Warehousing ~D;AD-603 (B) Digital Image Processing ~D;AD-603 (C) Information Retrieval ~D;AD-604 (A) Internet of Things ~O;AD-604 (B) Block Chain Technologies ~O;AD-604 (C) Compiler Design ~O",
    7: "AD-701 AI for Computer Vision;AD-702 (A) Cloud Computing ~D;AD-702 (B) Business Intelligence ~D;AD-702 (C) Computational Intelligence ~D;AD-702 (D) Predictive Analytics ~D;AD-703 (A) Data Visualization ~O;AD-703 (B) Mobile Application Development ~O;AD-703 (C) Advanced Statistical Analytics ~O;AD-703 (D) Social Media & Web Analytics ~O",
    8: "AD-801 Big Data;AD-802 (A) Natural Language Processing ~D;AD-802 (B) Reinforcement Learning ~D;AD-802 (C) Robotic Process Automation ~D;AD-803 (A) AI for Remote Sensing ~O;AD-803 (B) Augmented & Virtual Reality ~O;AD-803 (C) Managing Innovation and Entrepreneurship ~O",
  },
  ec: {
    3: "BT-301 Mathematics-III;EC-302 Electronic Measurements and Instrumentation;EC-303 Digital System Design;EC-304 Electronic Devices;EC-305 Network Analysis;EC-306 Electronic Measurements & Instrumentation Lab ~L",
    4: "ES-401 Energy & Environmental Engineering;EC-402 Signals & Systems;EC-403 Analog Communication;EC-404 Control System;EC-405 Analog Circuits;EC-406 Simulation Lab ~L",
    5: "EC-501 Microprocessor and its Applications;EC-502 Digital Communication;EC-503 (A) Communication Network and Transmission Lines ~D;EC-503 (B) Mobile Communication ~D;EC-503 (C) Advanced Control System ~D;EC-504 (A) Electromagnetic Theory ~O;EC-504 (B) Computer System Organization ~O;EC-504 (C) Process Control Instrumentation ~O",
    6: "EC-601 Digital Signal Processing;EC-602 Antennas and Wave Propagation;EC-603 (A) Data Communication ~D;EC-603 (B) CMOS Design ~D;EC-603 (C) Satellite Communication ~D;EC-604 (A) Microcontroller & Embedded System ~O;EC-604 (B) Biomedical Electronics ~O;EC-604 (C) Power Electronics ~O;EC-605 Data Communication Lab ~L;EC-606 Microcontroller & Embedded System Lab ~L",
    7: "EC-701 VLSI Design;EC-702 (A) Microwave Engineering ~D;EC-702 (B) Information Theory and Coding ~D;EC-702 (C) Nano Electronics ~D;EC-703 (A) Cellular Mobile Communication ~O;EC-703 (B) Internet of Things ~O;EC-703 (C) Probability Theory and Stochastic Processing ~O;EC-704 Microwave Lab ~L;EC-705 IoT Lab ~L",
    8: "EC-801 Optical Fibre Communication;EC-802 (A) AI & Signal Processing ~D;EC-802 (B) Wireless Communication ~D;EC-802 (C) 5G Technology ~D;EC-803 (A) Wireless Network ~O;EC-803 (B) Digital Image Processing ~O;EC-803 (C) Speech Processing ~O;EC-804 Advanced Communication Engg. Lab ~L",
  },
  ex: {
    3: "ES-301 Energy & Environmental Engineering;EX-302 Signals and Systems;EX-303 Electrical Measurements and Instruments;EX-304 Network Analysis;EX-305 Analog Electronics;EX-306 Computer Programming-I (Java) ~L",
    4: "BT-401 Mathematics-III;EX-402 Electrical Machine-I;EX-403 Digital Electronics Logic Design;EX-404 Power System-I;EX-405 Control System;EX-406 Python ~L",
    5: "EX-501 Electrical Machine-II;EX-502 Power Electronics;EX-503 (A) Electrical Power Generation & Economy ~D;EX-503 (B) Wind & Solar Energy ~D;EX-503 (C) Renewable Power Generation ~D;EX-504 (A) Industrial Electronics ~O;EX-504 (B) Electromagnetic Theory ~O;EX-504 (C) Electrical and Electronic Materials ~O;EX-506 MATLAB ~L",
    6: "EX-601 Power System-II;EX-602 Microprocessor & Micro-controller;EX-603 (A) Utilization of Electrical Engineering ~D;EX-603 (B) Energy Conservation & Management ~D;EX-603 (C) Electromagnetic Waves ~D;EX-604 (A) Electronic Instrumentation ~O;EX-604 (B) Internet of Things ~O;EX-604 (C) Analog & Digital Communication ~O;EX-605 Electronic Instrumentation Lab ~L;EX-606 Simulation Lab ~L;EX-608 Minor Project-II ~L",
    7: "EX-701 Power System Protection;EX-702 (A) Power Electronics Application to Power System ~D;EX-702 (B) HVDC & FACTS ~D;EX-702 (C) High Voltage Engineering ~D;EX-703 (A) Hybrid & Electrical Vehicles ~O;EX-703 (B) Energy Audit & Management ~O;EX-703 (C) Digital Signal Processing ~O;EX-704 Electrical CAD Lab ~L;EX-705 Energy Audit Lab ~L;EX-706 Major Project-I ~L",
    8: "EX-801 Electrical Drives;EX-802 (A) Power Quality Problems and Mitigation Techniques ~D;EX-802 (B) Special Machine ~D;EX-802 (C) SCADA Systems & Applications ~D;EX-802 (D) Application of AI in Electrical/Electronics Engg. ~D;EX-803 (A) Power Electronics Converters for Renewable Energy ~O;EX-803 (B) Environmental Issues, Policy, Standards & Regulations ~O;EX-803 (C) VLSI Circuits and Systems ~O;EX-803 (D) Data Analytics ~O;EX-804 Simulation Lab ~L;EX-805 Major Project-II ~L",
  },
  it: {
    3: "ES-301 Energy & Environmental Engineering;IT-302 Discrete Structure;IT-303 Data Structure;IT-304 Object Oriented Programming & Methodology;IT-305 Digital Circuits and Systems;IT-306 Java Programming Lab ~L",
    4: "BT-401 Mathematics-III;IT-402 Computer Architecture;IT-403 Analysis and Design of Algorithm;IT-404 Analog & Digital Communication;IT-405 Database Management System;IT-406 Introduction to MATLAB / SciLab / Web Design ~L;IT-407 Open Source Software Lab (Linux and R) ~L",
    5: "IT-501 Operating System;IT-502 Computer Networks;IT-503 (A) Theory of Computation ~D;IT-503 (B) Microprocessor and Interfacing ~D;IT-503 (C) Object Oriented Analysis and Design ~D;IT-504 (A) Artificial Intelligence ~O;IT-504 (B) E-Commerce & Governance ~O;IT-504 (C) Java Programming ~O;IT-505 Advanced Java Lab ~L",
    6: "IT-601 Computer Graphics & Multimedia;IT-602 Wireless and Mobile Computing;IT-603 (A) Compiler Design ~D;IT-603 (B) Data Mining ~D;IT-603 (C) Embedded Systems ~D;IT-604 (A) Intellectual Property Rights ~O;IT-604 (B) Software Engineering ~O;IT-604 (C) Wireless Sensor Networks ~O;IT-605 Programming in Python ~L;IT-606 Android Programming ~L",
    7: "IT-701 Soft Computing;IT-702 (A) Data Science ~D;IT-702 (B) Cloud Computing ~D;IT-702 (C) Simulation & Modeling ~D;IT-702 (D) Augmented and Virtual Reality ~D;IT-703 (A) Cyber Laws and Forensics ~O;IT-703 (B) Internet of Things ~O;IT-703 (C) Social Networks ~O;IT-703 (D) Digital Image Processing ~O;IT-704 Cloud Computing Lab ~L;IT-705 IoT Lab ~L",
    8: "IT-801 Information Security;IT-802 (A) Machine Learning ~D;IT-802 (B) Natural Language Processing ~D;IT-802 (C) Robotics ~D;IT-802 (D) Quantum Computing ~D;IT-803 (A) Blockchain Technology ~O;IT-803 (B) Human Computer Interaction ~O;IT-803 (C) 3D Printing and Design ~O;IT-803 (D) Parallel Computing ~O",
  },
};

const TAG_LABEL = { D: "Departmental elective", O: "Open elective", L: "Lab" };

function parseRgpv(str) {
  const seen = new Set();
  return str.split(";").map((x) => x.trim()).filter(Boolean).map((raw) => {
    let s = raw;
    let tag = "";
    const t = s.match(/ ~([DOL])$/);
    if (t) { tag = t[1]; s = s.slice(0, -3); }
    const m = s.match(/^([A-Z]{2,4}-\d{3}(?: \([A-D]\))?) (.+)$/);
    return m ? { code: m[1], name: m[2], tag } : { code: "", name: s, tag };
  }).filter((x) => {
    if (seen.has(x.name)) return false;
    seen.add(x.name);
    return true;
  });
}

const RGPV_CACHE = {};
function rgpvSem(branch, sem) {
  const k = branch + ":" + sem;
  if (!(k in RGPV_CACHE)) {
    const raw = (RGPV_SCHEME[branch] || {})[sem];
    RGPV_CACHE[k] = raw ? parseRgpv(raw) : null;
  }
  return RGPV_CACHE[k];
}

// Subject list for any college/branch/year/semester. RGPV years 2 to 4 are branch specific.
function subjectsFor(uniId, branch, year, sem) {
  if (uniId === "rgpv" && year >= 2) {
    const l = rgpvSem(branch, sem);
    if (l) return l.map((x) => x.name);
  }
  const yd = YEARS_DATA.find((y) => y.year === year);
  const sd = yd.semesters.find((s) => s.sem === sem) || yd.semesters[0];
  return sd.subjects;
}

function semesterFor(uni, branch, year, sem) {
  const base = getSemester(year, sem);
  if (uni.id === "rgpv" && year >= 2) {
    const list = rgpvSem(branch, sem);
    if (list) return { label: base.label, subjects: list.map((x) => x.name), items: list };
  }
  return base;
}

// RGPV subject names that differ slightly from the topic lists above.
const TOPIC_ALIAS = {
  "data structure": "Data Structures & Algorithms",
  "data structures": "Data Structures & Algorithms",
  "digital systems": "Digital Logic Design",
  "digital system design": "Digital Logic Design",
  "digital circuits and systems": "Digital Logic Design",
  "digital electronics logic design": "Digital Logic Design",
  "discrete structure": "Discrete Mathematics",
  "introduction to discrete structure & linear algebra": "Discrete Mathematics",
  "object oriented programming & methodology": "Object Oriented Programming",
  "computer organization & architecture": "Computer Organization",
  "computer architecture": "Computer Organization",
  "computer system organization": "Computer Organization",
  "operating system": "Operating Systems",
  "analysis & design of algorithm": "Design & Analysis of Algorithms",
  "analysis & design of algorithms": "Design & Analysis of Algorithms",
  "analysis and design of algorithm": "Design & Analysis of Algorithms",
  "database management system": "Database Management Systems",
  "software engineering with agile methodology": "Software Engineering",
  "electronic devices": "Electronic Devices & Circuits",
};
function topicsFor(name) {
  if (!name) return [];
  if (UNIT_TOPICS[name]) return UNIT_TOPICS[name];
  const k = TOPIC_ALIAS[name.toLowerCase()];
  return k ? UNIT_TOPICS[k] : [];
}
// END RGPV

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=IBM+Plex+Sans:wght@400;500;600&display=swap');

.vg-root {
  --ink: #090D22; --panel: #131C38; --panel-2: #1C2A4D; --line: rgba(237,230,214,0.10);
  --paper: #EDE6D6; --dim: #93A0B8;
  --amber: #F5A623; --teal: #4FD1C5; --violet: #B98CE0; --rose: #F17FA0; --gold: #E8C468; --blue: #5B9CF6;
  --safe-t: env(safe-area-inset-top, 0px); --safe-b: env(safe-area-inset-bottom, 0px);
  font-family: 'IBM Plex Sans', system-ui, sans-serif;
  color: var(--paper); background: var(--ink); color-scheme: dark;
  width: 100%; min-height: 100vh; min-height: 100dvh; position: relative;
  overflow-x: clip; -webkit-tap-highlight-color: transparent; -webkit-text-size-adjust: 100%;
}
.vg-root *, .vg-root *::before, .vg-root *::after { box-sizing: border-box; }
.vg-root button, .vg-root input, .vg-root select { font-family: inherit; font-size: 16px; color: inherit; }
.vg-root button { cursor: pointer; -webkit-appearance: none; appearance: none; }
.vg-root a { -webkit-touch-callout: none; }
.vg-root :focus-visible { outline: 2px solid var(--teal); outline-offset: 2px; }

/* Static background: notebook dots + soft colour washes. No animation, no 3D. */
.vg-bg {
  position: fixed; inset: 0; z-index: 0; pointer-events: none;
  background:
    radial-gradient(rgba(237,230,214,0.07) 1px, transparent 1.3px) 0 0 / 24px 24px,
    radial-gradient(120% 55% at 0% 0%, rgba(91,156,246,0.17), transparent 60%),
    radial-gradient(90% 45% at 100% 6%, rgba(245,166,35,0.12), transparent 55%),
    radial-gradient(100% 50% at 50% 100%, rgba(241,127,160,0.10), transparent 60%),
    linear-gradient(180deg, #0C1230 0%, var(--ink) 60%);
}

.vg-app {
  position: relative; z-index: 1; width: 100%;
  min-height: 100vh; min-height: 100dvh; padding-bottom: calc(92px + var(--safe-b));
}

/* Top app bar */
.vg-bar {
  position: sticky; top: 0; z-index: 30; display: flex; align-items: center; gap: 12px;
  min-height: 60px; padding: calc(8px + var(--safe-t)) 16px 8px;
  background: rgba(7,11,21,0.88); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line);
}
.vg-bar-title { flex: 1; min-width: 0; font-weight: 600; font-size: 16.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vg-brand { display: flex; align-items: center; gap: 10px; font-family: 'Fraunces', serif; font-weight: 600; font-size: 19px; }
.vg-icon-btn {
  width: 42px; height: 42px; border-radius: 50%; border: 1px solid var(--line); background: var(--panel);
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--paper); padding: 0;
}
.vg-icon-btn:active { background: var(--panel-2); }

.vg-main { padding: 18px 16px 8px; }
.vg-hero { padding: 4px 0 20px; }
.vg-h1 { font-family: 'Fraunces', serif; font-weight: 600; font-size: clamp(29px, 8.4vw, 36px); line-height: 1.1; margin: 0 0 12px; }
.vg-lede { color: var(--dim); font-size: 15px; line-height: 1.6; margin: 0; max-width: 640px; }
.vg-h2 { font-family: 'Fraunces', serif; font-weight: 600; font-size: 25px; line-height: 1.2; margin: 4px 0 0; }
.vg-sub-meta { font-size: 13.5px; color: var(--dim); }
.vg-subject-head { margin: 2px 0 16px; }

.vg-search {
  display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 8px 0 16px; margin-bottom: 12px;
  background: var(--panel); border: 1px solid var(--line); border-radius: 16px; color: var(--dim);
}
.vg-search:focus-within { border-color: var(--teal); color: var(--teal); }
.vg-search input { flex: 1; min-width: 0; height: 100%; background: none; border: none; outline: none; color: var(--paper); }
.vg-search input::placeholder { color: var(--dim); }
.vg-clear { width: 36px; height: 36px; border-radius: 50%; border: none; background: rgba(237,230,214,0.08); color: var(--dim); display: flex; align-items: center; justify-content: center; padding: 0; }

/* Horizontal chip rows */
.vg-chips {
  display: flex; gap: 8px; overflow-x: auto; padding: 2px 16px 4px; margin: 0 -16px 8px;
  scrollbar-width: none; -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain;
}
.vg-chips::-webkit-scrollbar { display: none; }
.vg-chip {
  flex: 0 0 auto; height: 42px; padding: 0 18px; border-radius: 999px; white-space: nowrap;
  border: 1px solid var(--line); background: var(--panel); color: var(--dim); font-size: 14.5px; font-weight: 500;
}
.vg-chip-on { background: var(--accent, var(--teal)); border-color: var(--accent, var(--teal)); color: var(--ink); font-weight: 600; }

.vg-label { font-size: 13px; font-weight: 600; color: var(--dim); margin: 18px 0 8px; }
.vg-stack { display: flex; flex-direction: column; gap: 10px; }
.vg-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: 10px; }

/* Rows & college cards */
.vg-college, .vg-row {
  display: flex; align-items: center; gap: 14px; width: 100%; min-height: 70px; padding: 14px; text-align: left;
  background: var(--panel); border: 1px solid var(--line); border-radius: 18px; color: var(--paper);
  transition: transform 0.12s ease, border-color 0.12s ease;
}
.vg-college:active, button.vg-row:active { transform: scale(0.985); border-color: var(--accent, var(--teal)); }
.vg-row-static { min-height: 0; padding: 12px 14px; }
.vg-avatar {
  width: 48px; height: 48px; border-radius: 15px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
  font-family: 'Fraunces', serif; font-weight: 700; font-size: 16px; color: var(--accent);
  background: color-mix(in srgb, var(--accent) 16%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
}
.vg-college-main, .vg-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.vg-college-name, .vg-row-title { font-weight: 600; font-size: 16px; line-height: 1.3; }
.vg-college-city, .vg-row-meta { font-size: 13px; color: var(--dim); line-height: 1.4; }
.vg-college-side { display: flex; align-items: center; gap: 6px; color: var(--dim); flex-shrink: 0; }
.vg-tag {
  flex-shrink: 0; font-size: 11.5px; font-weight: 600; padding: 3px 9px; border-radius: 999px; white-space: nowrap;
  color: var(--accent, var(--teal)); background: color-mix(in srgb, var(--accent, var(--teal)) 14%, transparent);
}

.vg-headcard {
  display: flex; align-items: center; gap: 14px; padding: 16px; margin-bottom: 14px; border-radius: 22px;
  background: linear-gradient(150deg, var(--panel-2), var(--panel)); border: 1px solid var(--line);
}
.vg-head-name { font-family: 'Fraunces', serif; font-size: 22px; font-weight: 600; line-height: 1.15; }
.vg-head-meta { font-size: 13px; color: var(--dim); margin-top: 4px; }

/* Segmented control */
.vg-seg { max-width: 560px; display: flex; gap: 4px; padding: 4px; margin: 2px 0 6px; background: var(--panel); border: 1px solid var(--line); border-radius: 16px; }
.vg-seg-btn { flex: 1; height: 42px; border: none; border-radius: 12px; background: none; color: var(--dim); font-size: 14.5px; font-weight: 500; padding: 0 6px; }
.vg-seg-on { background: var(--amber); color: var(--ink); font-weight: 600; }

/* Subject screen */
.vg-unit { background: var(--panel); border: 1px solid var(--line); border-radius: 18px; padding: 14px; }
.vg-unit-title { display: flex; gap: 10px; align-items: flex-start; font-weight: 600; font-size: 15.5px; line-height: 1.35; margin-bottom: 12px; }
.vg-unit-num {
  flex-shrink: 0; width: 26px; height: 26px; border-radius: 9px; display: flex; align-items: center; justify-content: center;
  font-size: 13px; color: var(--rose); background: color-mix(in srgb, var(--rose) 16%, transparent);
}
.vg-link {
  display: flex; align-items: center; gap: 10px; min-height: 58px; padding: 12px 14px; text-decoration: none; color: var(--paper);
  background: var(--ink); border: 1px solid var(--line); border-left: 3px solid var(--accent, var(--teal)); border-radius: 14px;
}
.vg-link:active { background: var(--panel-2); }
.vg-link > svg { color: var(--dim); flex-shrink: 0; }
.vg-link-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.vg-link-title { font-weight: 500; font-size: 14.5px; line-height: 1.35; word-break: break-word; }
.vg-link-meta { font-size: 12.5px; color: var(--dim); line-height: 1.45; }
.vg-section-gap { margin-top: 14px; }

.vg-cta {
  display: flex; align-items: center; gap: 14px; width: 100%; margin-top: 18px; padding: 16px; text-align: left; color: var(--paper);
  border-radius: 20px; border: 1px solid color-mix(in srgb, var(--amber) 40%, transparent);
  background: linear-gradient(120deg, rgba(245,166,35,0.14), rgba(185,140,224,0.08));
}
.vg-cta:active { transform: scale(0.99); }
.vg-cta-ico { width: 46px; height: 46px; border-radius: 15px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: var(--amber); color: var(--ink); }
.vg-cta-title { font-weight: 600; font-size: 15.5px; }
.vg-cta-text { font-size: 13px; color: var(--dim); margin-top: 2px; line-height: 1.45; }

.vg-kv { background: var(--panel); border: 1px solid var(--line); border-radius: 18px; overflow: hidden; }
.vg-kv-row { display: flex; justify-content: space-between; gap: 16px; padding: 14px 16px; border-bottom: 1px solid var(--line); font-size: 14.5px; }
.vg-kv-row:last-child { border-bottom: none; }
.vg-kv-row > span:first-child { color: var(--dim); flex-shrink: 0; }
.vg-kv-row > span:last-child { text-align: right; }

.vg-note { font-size: 12.5px; line-height: 1.55; color: var(--dim); margin: 2px 0; }
.vg-caption { font-size: 13px; line-height: 1.55; color: var(--dim); margin: 10px 0 4px; }
.vg-error { color: #ff9a9a; font-size: 13.5px; line-height: 1.45; }
.vg-loading { font-size: 13px; color: var(--dim); padding: 6px 2px; }
.vg-empty { text-align: center; padding: 48px 20px; border: 1px dashed var(--line); border-radius: 18px; color: var(--dim); }
.vg-empty b { display: block; color: var(--paper); font-family: 'Fraunces', serif; font-size: 18px; font-weight: 600; margin-bottom: 6px; }
.vg-foot { margin-top: 30px; text-align: center; font-size: 12.5px; color: var(--dim); line-height: 1.8; }
.vg-foot-name { font-family: 'Fraunces', serif; font-style: italic; font-weight: 600; color: var(--paper); }

/* Bottom tab bar */
.vg-tabbar {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 40; display: flex; align-items: stretch; justify-content: center;
  padding: 6px 8px calc(6px + var(--safe-b)); background: rgba(9,14,27,0.93);
  -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); border-top: 1px solid var(--line);
}
.vg-tab {
  max-width: 190px;
  flex: 1; min-height: 54px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
  background: none; border: none; border-radius: 14px; color: var(--dim); font-size: 11.5px; font-weight: 500; padding: 0;
}
.vg-tab-on { color: var(--amber); }
.vg-tab-ico { display: flex; align-items: center; justify-content: center; height: 30px; }
.vg-tab-pill { width: 46px; height: 30px; border-radius: 15px; display: flex; align-items: center; justify-content: center; background: linear-gradient(135deg, var(--amber), #ffb84d); color: var(--ink); }

/* Bottom sheets */
.vg-backdrop { position: fixed; inset: 0; z-index: 60; display: flex; align-items: flex-end; justify-content: center; background: rgba(3,6,12,0.68); animation: vg-fade 0.18s ease both; }
.vg-sheet {
  width: 100%; max-width: 520px; max-height: 92vh; max-height: 92dvh; display: flex; flex-direction: column;
  background: var(--panel); border: 1px solid var(--line); border-bottom: none; border-radius: 26px 26px 0 0;
  padding-bottom: var(--safe-b); animation: vg-up 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.vg-sheet-tall { height: 92vh; height: 92dvh; }
.vg-grab { width: 42px; height: 4px; border-radius: 4px; background: rgba(237,230,214,0.24); margin: 10px auto 0; flex-shrink: 0; }
.vg-sheet-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 20px 8px; flex-shrink: 0; }
.vg-sheet-sub { font-size: 12.5px; font-weight: 600; color: var(--amber); }
.vg-sheet-title { font-family: 'Fraunces', serif; font-size: 22px; font-weight: 600; word-break: break-word; }
.vg-sheet-body > * { flex-shrink: 0; }
.vg-sheet-body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding: 6px 20px 24px; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }

.vg-field { font-size: 13px; font-weight: 600; color: var(--dim); margin-top: 8px; }
.vg-input { width: 100%; height: 52px; padding: 0 14px; background: var(--ink); border: 1px solid var(--line); border-radius: 14px; color: var(--paper); outline: none; }
.vg-input:focus { border-color: var(--teal); }
.vg-btn { width: 100%; height: 54px; margin-top: 10px; border: none; border-radius: 16px; background: var(--amber); color: var(--ink); font-weight: 600; }
.vg-btn:disabled { opacity: 0.55; }
.vg-btn-ghost { background: transparent; border: 1px solid var(--line); color: var(--paper); }
.vg-btn-google { background: #fff; color: #1f1f1f; }
.vg-textbtn { align-self: flex-start; background: none; border: none; color: var(--teal); font-size: 14px; padding: 8px 0; }
.vg-drop { display: flex; align-items: center; justify-content: center; text-align: center; min-height: 88px; padding: 12px; border: 1.5px dashed rgba(237,230,214,0.26); border-radius: 16px; color: var(--dim); font-size: 14.5px; overflow-wrap: anywhere; cursor: pointer; }
.vg-drop:active { border-color: var(--teal); }
.vg-wrapchips { display: flex; flex-wrap: wrap; gap: 8px; }
.vg-mini { height: 36px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--ink); color: var(--dim); font-size: 13px; }
.vg-mini:active { border-color: var(--gold); color: var(--gold); }
.vg-progress { height: 6px; border-radius: 6px; overflow: hidden; background: var(--ink); }
.vg-progress > div { height: 100%; background: linear-gradient(90deg, var(--amber), var(--teal)); transition: width 0.2s ease; }

/* Splash */
.vg-splashscr { position: relative; z-index: 1; min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 24px; text-align: center; overflow: hidden; animation: vg-fade 0.3s ease both; }
.vg-splash-logo { width: 108px; height: 108px; border-radius: 32px; display: flex; align-items: center; justify-content: center; background: linear-gradient(150deg, var(--panel-2), var(--panel)); border: 1px solid var(--line); box-shadow: 0 0 70px rgba(245,166,35,0.20); }
.vg-splash-logo .vg-logo-ring { stroke-dasharray: 107; stroke-dashoffset: 107; animation: vg-draw 1s 0.15s ease forwards; }
.vg-splash-logo .vg-logo-bolt { transform-box: fill-box; transform-origin: center; animation: vg-pop 0.5s 0.85s ease both; }
.vg-splash-name { font-family: 'Fraunces', serif; font-weight: 700; font-size: 32px; line-height: 1.1; margin-top: 8px; animation: vg-rise 0.6s 0.5s ease both; }
.vg-splash-tag { max-width: 280px; color: var(--dim); font-size: 15px; line-height: 1.5; animation: vg-rise 0.6s 0.85s ease both; }
.vg-splash-bar { position: absolute; left: 50%; bottom: calc(52px + var(--safe-b)); width: 120px; height: 4px; margin-left: -60px; border-radius: 4px; background: rgba(237,230,214,0.12); overflow: hidden; }
.vg-splash-bar > div { height: 100%; width: 100%; background: linear-gradient(90deg, var(--amber), var(--teal)); transform-origin: left; animation: vg-fill 2s ease both; }

/* Decorative symbols (static) */
.vg-doodle { position: absolute; font-family: 'Fraunces', serif; font-weight: 700; color: var(--paper); opacity: 0.1; pointer-events: none; user-select: none; line-height: 1; }

/* Home hero, quick tiles, streak */
.vg-hero2 { position: relative; overflow: hidden; padding: 20px 18px 18px; margin-bottom: 16px; border-radius: 26px; border: 1px solid rgba(237,230,214,0.14); background: linear-gradient(135deg, rgba(245,166,35,0.22), rgba(241,127,160,0.15) 52%, rgba(91,156,246,0.17)), var(--panel); }
.vg-hero2 > *:not(.vg-doodle) { position: relative; }
.vg-greet { font-size: 14px; font-weight: 600; color: var(--gold); margin-bottom: 8px; }
.vg-streak { display: inline-flex; align-items: center; gap: 6px; margin-top: 14px; padding: 7px 13px; border-radius: 999px; font-size: 13px; font-weight: 600; background: rgba(9,13,34,0.55); border: 1px solid rgba(245,166,35,0.45); color: var(--amber); }
.vg-quick { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 18px; }
.vg-qtile { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 14px 6px; border-radius: 20px; font-size: 13px; font-weight: 600; color: var(--paper); border: 1px solid color-mix(in srgb, var(--accent) 38%, transparent); background: color-mix(in srgb, var(--accent) 13%, var(--panel)); transition: transform 0.12s ease; }
.vg-qtile:active { transform: scale(0.94); }
.vg-qico { width: 42px; height: 42px; border-radius: 14px; display: flex; align-items: center; justify-content: center; background: var(--accent); color: var(--ink); }
.vg-continue { display: flex; align-items: center; gap: 14px; width: 100%; margin-bottom: 18px; padding: 14px; text-align: left; color: var(--paper); border-radius: 20px; border: 1px solid color-mix(in srgb, var(--teal) 45%, transparent); background: linear-gradient(120deg, rgba(79,209,197,0.18), rgba(91,156,246,0.10)); }
.vg-continue:active { transform: scale(0.99); }
.vg-continue-ico { width: 44px; height: 44px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: var(--teal); color: var(--ink); }
.vg-continue-k { font-size: 12.5px; font-weight: 600; color: var(--teal); }
.vg-continue-t { font-weight: 600; font-size: 15.5px; line-height: 1.3; }
.vg-continue-m { font-size: 12.5px; color: var(--dim); margin-top: 1px; }

/* Subject icon tiles */
.vg-subj-ico { width: 46px; height: 46px; border-radius: 15px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; font-size: 22px; background: color-mix(in srgb, var(--accent) 18%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 42%, transparent); }
.vg-subj-ico.big { width: 58px; height: 58px; border-radius: 19px; font-size: 29px; }
.vg-subject-flex { display: flex; align-items: center; gap: 14px; }

/* File viewer */
.vg-dl-name { font-weight: 600; font-size: 15.5px; word-break: break-word; }
.vg-pdf-pages { display: flex; flex-direction: column; gap: 10px; }
.vg-pdf-page { width: 100%; background: #fff; border-radius: 6px; overflow: hidden; }
.vg-frame { flex: 1; min-height: 50vh; width: 100%; border: 0; border-radius: 14px; background: #fff; }
.vg-img { max-width: 100%; max-height: 60vh; align-self: center; border-radius: 14px; object-fit: contain; }

/* Tablets, laptops and desktops: use the whole screen */
@media (min-width: 700px) {
  .vg-main { padding: 24px 32px 8px; }
  .vg-bar { padding-left: 32px; padding-right: 32px; }
  .vg-chips { flex-wrap: wrap; overflow: visible; margin: 0 0 8px; padding: 2px 0 4px; }
  .vg-search { max-width: 640px; }
  .vg-credit { margin-left: 32px; margin-right: 32px; }
  .vg-backdrop { align-items: center; }
  .vg-sheet { max-width: 640px; border-radius: 24px; border-bottom: 1px solid var(--line); max-height: 88vh; max-height: 88dvh; }
  .vg-sheet-tall { max-width: 820px; height: 88vh; height: 88dvh; }
  .vg-toast { bottom: calc(96px + var(--safe-b)); }
}
@media (min-width: 1100px) {
  .vg-main { padding-left: 48px; padding-right: 48px; }
  .vg-bar { padding-left: 48px; padding-right: 48px; }
  .vg-credit { margin-left: 48px; margin-right: 48px; }
}

.vg-topics { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; counter-reset: unit; }
.vg-topics li { counter-increment: unit; display: flex; gap: 12px; padding: 12px 14px; font-size: 14.5px; line-height: 1.4; background: var(--ink); border: 1px solid var(--line); border-radius: 14px; }
.vg-topics li::before { content: "Unit " counter(unit); flex-shrink: 0; min-width: 48px; padding-top: 1px; font-size: 12.5px; font-weight: 600; color: var(--rose); }

/* Telegram */
.vg-tg { display: flex; align-items: center; gap: 14px; margin-bottom: 18px; padding: 14px; text-decoration: none; color: var(--paper); border-radius: 20px; border: 1px solid rgba(42,171,238,0.5); background: linear-gradient(120deg, rgba(42,171,238,0.22), rgba(42,171,238,0.06)); }
.vg-tg:active { transform: scale(0.99); }
.vg-tg-ico { width: 46px; height: 46px; border-radius: 50%; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: #2AABEE; color: #fff; }
.vg-tg-main { flex: 1; min-width: 0; }
.vg-tg-t { font-weight: 600; font-size: 15.5px; }
.vg-tg-m { font-size: 12.5px; color: var(--dim); margin-top: 2px; line-height: 1.4; }
.vg-tg-join { flex-shrink: 0; padding: 8px 16px; border-radius: 999px; background: #2AABEE; color: #fff; font-size: 13.5px; font-weight: 600; }
a.vg-btn { display: flex; align-items: center; justify-content: center; gap: 8px; text-decoration: none; }
.vg-btn-tg { background: #2AABEE; color: #fff; }

/* Offline, danger, legal */
.vg-offline { padding: 9px 16px; font-size: 13px; text-align: center; color: var(--ink); background: var(--amber); }
.vg-btn-danger { background: #e5484d; color: #fff; }
.vg-danger { color: #ff8a8a; }
.vg-legal p { margin: 0 0 10px; font-size: 14px; line-height: 1.6; color: var(--dim); }
.vg-legal b { color: var(--paper); }

/* Credit footer */
.vg-credit { margin: 34px 16px 0; padding: 0 0 8px; text-align: center; }
.vg-credit-rule { height: 1px; margin-bottom: 20px; background: linear-gradient(90deg, transparent, rgba(245,166,35,0.55), rgba(79,209,197,0.55), transparent); }
.vg-credit-logo { display: inline-flex; align-items: center; gap: 8px; font-family: 'Fraunces', serif; font-weight: 600; font-size: 16px; color: var(--paper); }
.vg-credit-line { max-width: 300px; margin: 10px auto 0; font-size: 13px; line-height: 1.6; color: var(--dim); }
.vg-credit-by { margin: 14px 0 0; font-size: 13px; color: var(--dim); }
.vg-credit-by span { font-family: 'Fraunces', serif; font-style: italic; font-weight: 700; font-size: 15px; color: var(--amber); }

/* Small touches */
.vg-label::before { content: ""; display: inline-block; width: 14px; height: 3px; margin-right: 8px; vertical-align: middle; border-radius: 2px; background: var(--amber); }
.vg-chip:active, .vg-seg-btn:active, .vg-tab:active { transform: scale(0.94); }
.vg-tab-on { background: rgba(245,166,35,0.10); }
.vg-savebtn-on svg { animation: vg-pop 0.35s ease both; }
.vg-list > * { animation: vg-rise 0.4s ease backwards; }
.vg-list > *:nth-child(2) { animation-delay: 0.04s; } .vg-list > *:nth-child(3) { animation-delay: 0.08s; }
.vg-list > *:nth-child(4) { animation-delay: 0.12s; } .vg-list > *:nth-child(5) { animation-delay: 0.16s; }
.vg-list > *:nth-child(n+6) { animation-delay: 0.2s; }
.vg-login-card { animation: vg-rise 0.5s 0.1s ease backwards; }

/* Note rows with save button */
.vg-linkrow { display: flex; gap: 8px; align-items: stretch; }
.vg-linkrow .vg-link { flex: 1; min-width: 0; }
.vg-savebtn { width: 50px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; padding: 0; border-radius: 14px; border: 1px solid var(--line); background: var(--ink); color: var(--dim); }
.vg-savebtn:active { background: var(--panel-2); }
.vg-savebtn-on { color: var(--amber); border-color: color-mix(in srgb, var(--amber) 50%, transparent); }

/* Login */
.vg-login { position: relative; z-index: 1; max-width: 520px; min-height: 100vh; min-height: 100dvh; margin: 0 auto; padding: calc(36px + var(--safe-t)) 20px calc(28px + var(--safe-b)); display: flex; flex-direction: column; justify-content: center; gap: 24px; }
.vg-login-top { display: flex; flex-direction: column; gap: 12px; }
.vg-login-card { background: var(--panel); border: 1px solid var(--line); border-radius: 24px; padding: 18px; }
.vg-form { display: flex; flex-direction: column; gap: 8px; }
.vg-splash { position: relative; z-index: 1; min-height: 100vh; min-height: 100dvh; display: flex; align-items: center; justify-content: center; }

/* AI chat answers */
.vg-msg-ai { white-space: normal; max-width: 94%; }
.vg-msg-ai p { margin: 0 0 8px; }
.vg-msg-ai p:last-child { margin-bottom: 0; }
.vg-msg-ai ul, .vg-msg-ai ol { margin: 4px 0 8px; padding-left: 20px; }
.vg-msg-ai li { margin: 3px 0; }
.vg-md-h { font-weight: 700; margin: 8px 0 4px; }
.vg-pre { margin: 8px 0; padding: 12px; overflow-x: auto; font-size: 13px; line-height: 1.5; border-radius: 12px; background: var(--ink); border: 1px solid var(--line); }
.vg-pre code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre; }
.vg-code-inline { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9em; padding: 1px 6px; border-radius: 6px; background: rgba(237,230,214,0.12); }
.vg-table-wrap { overflow-x: auto; margin: 8px 0; }
.vg-table-wrap table { border-collapse: collapse; font-size: 13px; }
.vg-table-wrap th, .vg-table-wrap td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; }
.vg-table-wrap th { background: rgba(237,230,214,0.08); }
.vg-msg-img { display: block; max-width: 100%; max-height: 220px; margin-bottom: 6px; border-radius: 10px; }
.vg-msg-tool { margin: -6px 0 0 6px; padding: 2px 0; font-size: 12.5px; color: var(--dim); }
.vg-newchat { align-self: center; padding: 4px 12px; font-size: 13px; color: var(--dim); }
.vg-attach-prev { display: flex; align-items: center; gap: 10px; padding: 0 20px 8px; }
.vg-attach-prev img { height: 56px; border-radius: 10px; border: 1px solid var(--line); }
.vg-attach { cursor: pointer; width: 46px; height: 46px; }
.vg-compose { align-items: flex-end; }
.vg-compose textarea { flex: 1; min-width: 0; min-height: 46px; max-height: 120px; resize: none; padding: 12px 16px; line-height: 1.4; border-radius: 23px; background: var(--ink); border: 1px solid var(--line); outline: none; color: var(--paper); font-family: inherit; font-size: 16px; }
.vg-compose textarea:focus { border-color: var(--teal); }

/* AI chat */
.vg-chat { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; padding: 6px 20px 12px; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
.vg-msg { max-width: 88%; padding: 11px 14px; border-radius: 18px; font-size: 14.5px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.vg-msg-ai { align-self: flex-start; background: var(--panel-2); border-bottom-left-radius: 6px; }
.vg-msg-user { align-self: flex-end; background: var(--amber); color: var(--ink); border-bottom-right-radius: 6px; }
.vg-suggest { display: flex; gap: 8px; overflow-x: auto; padding: 0 20px 10px; scrollbar-width: none; flex-shrink: 0; }
.vg-suggest::-webkit-scrollbar { display: none; }
.vg-compose { display: flex; gap: 8px; padding: 10px 16px 14px; border-top: 1px solid var(--line); flex-shrink: 0; }
.vg-compose input { flex: 1; min-width: 0; height: 52px; padding: 0 16px; border-radius: 26px; background: var(--ink); border: 1px solid var(--line); outline: none; color: var(--paper); }
.vg-compose input:focus { border-color: var(--teal); }
.vg-send { width: 52px; height: 52px; border-radius: 50%; border: none; background: var(--amber); color: var(--ink); display: flex; align-items: center; justify-content: center; flex-shrink: 0; padding: 0; }
.vg-send:disabled { opacity: 0.5; }
.vg-dots { display: inline-flex; gap: 4px; }
.vg-dots span { width: 6px; height: 6px; border-radius: 50%; background: var(--teal); animation: vg-bounce 1.1s ease-in-out infinite; }
.vg-dots span:nth-child(2) { animation-delay: 0.15s; }
.vg-dots span:nth-child(3) { animation-delay: 0.3s; }

.vg-toast {
  position: fixed; left: 16px; right: 16px; bottom: calc(92px + var(--safe-b)); margin: 0 auto; max-width: 440px; z-index: 80;
  padding: 12px 16px; text-align: center; font-size: 14px; line-height: 1.4;
  background: var(--panel-2); border: 1px solid var(--amber); border-radius: 14px; box-shadow: 0 10px 30px rgba(0,0,0,0.5);
  animation: vg-up 0.2s ease both;
}

@keyframes vg-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes vg-up { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: translateY(0); } }
@keyframes vg-rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
@keyframes vg-draw { to { stroke-dashoffset: 0; } }
@keyframes vg-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes vg-pop { 0% { opacity: 0; transform: scale(0.5); } 60% { opacity: 1; transform: scale(1.22); } 100% { opacity: 1; transform: scale(1); } }
@keyframes vg-bounce { 0%, 60%, 100% { transform: translateY(0); opacity: 0.5; } 30% { transform: translateY(-4px); opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .vg-root *, .vg-root *::before, .vg-root *::after { animation: none !important; transition: none !important; }
  .vg-splash-logo .vg-logo-ring { stroke-dashoffset: 0 !important; }
}
`;

const TABS = [
  { id: "study", label: "Study" },
  { id: "syllabus", label: "Syllabus" },
  { id: "about", label: "About" },
];

const ICONS = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  upload: "M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-8 8a8 8 0 0 1 16 0",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.3-4.3",
  chevron: "M9 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  ext: "M7 17 17 7M9 7h8v8",
  close: "M6 6l12 12M18 6 6 18",
  send: "M5 12h14m0 0-6-6m6 6-6 6",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  play: "M8 5v14l11-7z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6",
  flag: "M5 21V4m0 0h12l-2 4 2 4H5",
  paperclip: "M21 12.5l-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l9-9a3.7 3.7 0 0 1 5.2 5.2l-9 9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2",
  stop: "M7 7h10v10H7z",
  telegram: "M21.5 4.5 2.5 11.8l5.4 2 2 6 3-3.6 5 3.8zM7.9 13.8l13.6-9.3",
};

function Icon({ name, size = 20, fill = false }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

function cx() {
  return Array.prototype.filter.call(arguments, Boolean).join(" ");
}

function Logo({ size = 26, idSuffix = "a" }) {
  const gradId = `lms-grad-${idSuffix}`;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="40" y2="40">
          <stop stopColor="#F5A623" />
          <stop offset="1" stopColor="#4FD1C5" />
        </linearGradient>
      </defs>
      <circle className="vg-logo-ring" cx="20" cy="20" r="17" stroke={`url(#${gradId})`} strokeWidth="3" />
      <path className="vg-logo-bolt" d="M22 7 L12.5 22.5 H19 L17 33 L29 16.5 H21.5 L22 7 Z" fill={`url(#${gradId})`} />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Study assistant (works offline from the site's own syllabus data)
// ---------------------------------------------------------------------------
const STOP = new Set(["what", "should", "how", "the", "and", "for", "with", "study", "before", "after", "topic", "topics", "notes", "about", "from", "that", "this", "explain", "help", "need", "want", "where", "which", "can", "you", "tell", "kya", "hai", "hota", "paper", "exam", "give", "are", "does", "into"]);
const ALIASES = { os: "operating systems", dbms: "database management systems", cn: "computer networks", dsa: "data structures algorithms", daa: "design analysis algorithms", toc: "theory computation", oop: "object oriented programming", oops: "object oriented programming", ml: "machine learning", se: "software engineering", cd: "compiler design", coa: "computer organization", dld: "digital logic design", dm: "discrete mathematics" };

function localAnswer(q) {
  const words = q.toLowerCase().split(/[^a-z0-9+#]+/)
    .flatMap((w) => (ALIASES[w] ? ALIASES[w].split(" ") : [w]))
    .filter((w) => w.length > 2 && !STOP.has(w));
  const hits = [];
  YEARS_DATA.forEach((y) => y.semesters.forEach((s) => s.subjects.forEach((sub) => {
    const sl = sub.toLowerCase();
    let score = 0;
    const matched = [];
    words.forEach((w) => { if (sl.includes(w)) score += 3; });
    topicsFor(sub).forEach((t) => {
      const tl = t.toLowerCase();
      const m = words.filter((w) => tl.includes(w)).length;
      if (m) { score += m * 2; matched.push(t); }
    });
    if (score) hits.push({ y, s, sub, matched, score });
  })));
  RGPV_BRANCHES.forEach((b) => [3, 4, 5, 6, 7, 8].forEach((sm) => (rgpvSem(b.id, sm) || []).forEach((x) => {
    const sl = x.name.toLowerCase();
    let score = 0;
    words.forEach((w) => { if (sl.includes(w)) score += 3; });
    if (score) hits.push({ y: { label: `RGPV ${b.label}` }, s: { label: `Semester ${sm}` }, sub: x.name, matched: [], score: score - 0.5 });
  })));
  hits.sort((a, b) => b.score - a.score);
  const seenSub = new Set();
  const top = hits.filter((h) => { if (seenSub.has(h.sub)) return false; seenSub.add(h.sub); return true; }).slice(0, 3);
  if (!top.length) {
    return "I couldn't match that to a subject or topic. Try a subject name (like Operating Systems) or a topic (like Normalization), or browse by year and semester from the Home tab.";
  }
  const lines = top.map((h) => {
    const topics = (h.matched.length ? h.matched : topicsFor(h.sub).slice(0, 3)).slice(0, 3).join(", ");
    return `${h.sub}\n${h.y.label}, ${h.s.label}\nTopics: ${topics}`;
  });
  return `Here is where to look:\n\n${lines.join("\n\n")}\n\nOpen the subject from Home → your college → Study. Free notes, PYQs and test series are inside.`;
}

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------
function Sheet({ open, onClose, title, subtitle, tall, children }) {
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(e) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="vg-backdrop" onClick={onClose}>
      <div className={cx("vg-sheet", tall && "vg-sheet-tall")} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="vg-grab" />
        <div className="vg-sheet-head">
          <div>
            {subtitle && <div className="vg-sheet-sub">{subtitle}</div>}
            <div className="vg-sheet-title">{title}</div>
          </div>
          <button className="vg-icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ChipRow({ items, active, onSelect }) {
  return (
    <div className="vg-chips">
      {items.map((it) => (
        <button key={it.id} className={cx("vg-chip", active === it.id && "vg-chip-on")} style={it.color ? { "--accent": it.color } : undefined} onClick={() => onSelect(it.id)}>
          {it.label}
        </button>
      ))}
    </div>
  );
}

function Segmented({ items, active, onChange }) {
  return (
    <div className="vg-seg" role="tablist">
      {items.map((i) => (
        <button key={i.id} role="tab" aria-selected={active === i.id} className={cx("vg-seg-btn", active === i.id && "vg-seg-on")} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

function LinkCard({ href, title, meta, tag, accent, onClick, onSave, saved, onDelete, onReport }) {
  return (
    <div className="vg-linkrow">
      <a className="vg-link" style={{ "--accent": accent || "var(--teal)" }} href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>
        <span className="vg-link-main">
          <span className="vg-link-title">{title}</span>
          {meta && <span className="vg-link-meta">{meta}</span>}
        </span>
        {tag && <span className="vg-tag">{tag}</span>}
        <Icon name="ext" size={16} />
      </a>
      {onSave && (
        <button className={cx("vg-savebtn", saved && "vg-savebtn-on")} onClick={onSave} aria-pressed={!!saved} aria-label={saved ? "Remove from saved" : "Save this note"}>
          <Icon name="bookmark" size={19} fill={!!saved} />
        </button>
      )}
      {onDelete && (
        <button className="vg-savebtn" onClick={onDelete} aria-label="Delete this upload"><Icon name="trash" size={18} /></button>
      )}
      {onReport && (
        <button className="vg-savebtn" onClick={onReport} aria-label="Report this upload"><Icon name="flag" size={18} /></button>
      )}
    </div>
  );
}

// Stable id for a Downloads / Saved entry, so saving twice never duplicates it.
function itemId(kind, url) {
  let h = 5381;
  for (let i = 0; i < url.length; i++) h = ((h << 5) + h + url.charCodeAt(i)) | 0;
  return (kind === "saved" ? "sv_" : "dl_") + (h >>> 0).toString(36) + url.length.toString(36);
}

function fmtDate(ts) {
  return ts ? new Date(ts * 1000).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
}

function initialsOf(uni) {
  if (uni.isGroup || /^IIT/.test(uni.name)) return "IIT";
  return uni.name.split(" ").filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

function CollegeRow({ uni, onOpen }) {
  const badge = uni.isGroup ? `${uni.memberCount} campuses` : uni.nirf ? `NIRF ${uni.nirf}` : uni.type;
  return (
    <button className="vg-college" style={{ "--accent": TYPE_COLOR[uni.type] }} onClick={() => onOpen(uni)}>
      <span className="vg-avatar">{initialsOf(uni)}</span>
      <span className="vg-college-main">
        <span className="vg-college-name">{uni.name}</span>
        <span className="vg-college-city">{uni.city}</span>
      </span>
      <span className="vg-college-side">
        <span className="vg-tag" style={{ "--accent": TYPE_COLOR[uni.type] }}>{badge}</span>
        <Icon name="chevron" size={18} />
      </span>
    </button>
  );
}

const YEAR_COLORS = ["var(--teal)", "var(--amber)", "var(--violet)", "var(--rose)"];
const YEAR_ITEMS = YEARS_DATA.map((y, i) => ({ id: y.year, label: y.label, color: YEAR_COLORS[i % YEAR_COLORS.length] }));
const SUBJ_COLORS = ["var(--teal)", "var(--amber)", "var(--violet)", "var(--rose)", "var(--blue)", "var(--gold)"];
const EMOJI_RULES = [
  [/math|calculus|algebra|discrete|probability|statistic/, "📐"], [/physic/, "⚛️"], [/chem/, "🧪"],
  [/data struct|algorithm/, "🌳"], [/database|dbms/, "🗄️"], [/network/, "🌐"], [/operating/, "⚙️"],
  [/machine|artificial|intelligen|learning/, "🤖"], [/electr|circuit|digital|signal/, "🔌"],
  [/mechanic|thermo|manufactur/, "🔧"], [/english|communicat|environment|ethic/, "✍️"],
  [/graphic|drawing|workshop/, "📏"], [/compiler|automata|computation/, "🧠"],
  [/software|web|program|python|java|c\+\+|object|computer|cyber|cloud/, "💻"],
];
function subjectEmoji(name) {
  const n = name.toLowerCase();
  for (let i = 0; i < EMOJI_RULES.length; i++) if (EMOJI_RULES[i][0].test(n)) return EMOJI_RULES[i][1];
  return "📘";
}
function dayNum(d) { return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }

function semItems(year) {
  return YEARS_DATA.find((y) => y.year === year).semesters.map((s) => ({ id: s.sem, label: s.label }));
}

function UploadCta({ title, text, onClick }) {
  return (
    <button className="vg-cta" onClick={onClick}>
      <span className="vg-cta-ico"><Icon name="upload" size={22} /></span>
      <span>
        <div className="vg-cta-title">{title}</div>
        <div className="vg-cta-text">{text}</div>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// College sections
// ---------------------------------------------------------------------------
function BranchPicker({ uni, year, branch, setBranch }) {
  if (uni.id !== "rgpv" || year < 2) return null;
  const items = RGPV_BRANCHES.map((b, i) => ({ id: b.id, label: b.label, color: YEAR_COLORS[i % YEAR_COLORS.length] }));
  return (
    <>
      <div className="vg-label" style={{ marginTop: 6 }}>Branch</div>
      <ChipRow items={items} active={branch} onSelect={setBranch} />
    </>
  );
}

function StudyView({ uni, year, sem, setYear, setSem, branch, setBranch, onPickSubject, onUpload, uploadedNotes }) {
  const cur = semesterFor(uni, branch, year, sem);
  const subjects = cur.subjects;
  return (
    <>
      <div className="vg-label">Year</div>
      <ChipRow items={YEAR_ITEMS} active={year} onSelect={setYear} />
      <div className="vg-label" style={{ marginTop: 6 }}>Semester</div>
      <ChipRow items={semItems(year)} active={sem} onSelect={setSem} />
      <BranchPicker uni={uni} year={year} branch={branch} setBranch={setBranch} />
      <div className="vg-label">Subjects</div>
      <div className="vg-list">
        {subjects.map((s, idx) => {
          const n = (uploadedNotes[`${uni.id}::${s}`] || []).filter((x) => x.type !== "pyq" && x.type !== "syllabus").length;
          const topics = topicsFor(s).length;
          const it = cur.items ? cur.items[idx] : null;
          const parts = [];
          if (it && it.code) parts.push(it.code);
          if (it && it.tag) parts.push(TAG_LABEL[it.tag]);
          parts.push(topics ? `${topics} topics` : "General notes");
          if (n) parts.push(`${n} uploaded`);
          return (
            <button key={s} className="vg-row" onClick={() => onPickSubject(s)}>
              <span className="vg-subj-ico" style={{ "--accent": SUBJ_COLORS[idx % SUBJ_COLORS.length] }}>{subjectEmoji(s)}</span>
              <span className="vg-row-main">
                <span className="vg-row-title">{s}</span>
                <span className="vg-row-meta">{parts.join(" · ")}</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          );
        })}
      </div>
      {uni.id === "rgpv" && year >= 2 && <p className="vg-caption">Subject list as per the RGPV scheme for your branch. In each elective group your college offers one subject.</p>}
      <UploadCta title="Upload your notes" text="Share a PDF, document or image. It becomes free for everyone, or stays private to you." onClick={onUpload} />
    </>
  );
}

function SyllabusView({ uni, year, sem, setYear, setSem, branch, setBranch, onPick, countFor }) {
  const rg = uni.id === "rgpv" && year >= 2 ? rgpvSem(branch, sem) : null;
  const yearData = YEARS_DATA.find((y) => y.year === year);
  const real = uni.id === "rgpv" && year === 1;
  const cur = real
    ? RGPV_SYLLABUS.find((s) => s.semester === sem) || RGPV_SYLLABUS[0]
    : yearData.semesters.find((s) => s.sem === sem) || yearData.semesters[0];
  const row = (key, name, meta, parts) => (
    <button key={key} className="vg-row" onClick={() => onPick(name, meta)}>
      <span className="vg-row-main">
        <span className="vg-row-title">{name}</span>
        <span className="vg-row-meta">{[...parts, countFor(name) ? "Syllabus file added" : ""].filter(Boolean).join(" · ")}</span>
      </span>
      <Icon name="chevron" size={18} />
    </button>
  );
  return (
    <>
      <div className="vg-label">Year</div>
      <ChipRow items={YEAR_ITEMS} active={year} onSelect={setYear} />
      <div className="vg-label" style={{ marginTop: 6 }}>Semester</div>
      <ChipRow items={semItems(year)} active={sem} onSelect={setSem} />
      <BranchPicker uni={uni} year={year} branch={branch} setBranch={setBranch} />
      <p className="vg-caption">
        {rg
          ? "RGPV scheme for the branch you picked (AICTE Flexible Curricula). Electives are grouped: you study one subject from each group, as offered by your college. Tap a subject to see its syllabus."
          : real
          ? "From the official RGPV scheme (AICTE Flexible Curricula, July 2022). Group B branches take Chemistry and Physics in the opposite semester. Tap a subject to see its syllabus."
          : "Common B.Tech subject list. Tap a subject to see its topics and syllabus file."}
      </p>
      <div className="vg-list">
        {rg
          ? rg.map((x, i) => row(i, x.name, x, [x.code, x.tag ? TAG_LABEL[x.tag] : ""]))
          : real
          ? cur.subjects.map((x, i) => row(i, x.name, x, [x.code, x.scheme, `${x.credits} credits`]))
          : cur.subjects.map((x, i) => row(i, x, null, []))}
      </div>
    </>
  );
}

function SyllabusSheet({ open, onClose, subject, meta, semLabel, files, onOpenFile, onOpenSubject, onUpload, uni }) {
  const topics = subject ? topicsFor(subject) : [];
  const info = [meta && meta.code, meta && meta.tag ? TAG_LABEL[meta.tag] : "", meta && meta.scheme, meta && meta.credits ? `${meta.credits} credits` : "", semLabel].filter(Boolean).join(" · ");
  return (
    <Sheet open={open} onClose={onClose} tall title={subject || "Syllabus"} subtitle={info || "Syllabus"}>
      <div className="vg-sheet-body">
        <div className="vg-label" style={{ marginTop: 0 }}>Official syllabus</div>
        {files.length > 0 ? (
          <div className="vg-stack">
            {files.map((f, i) => (
              <LinkCard
                key={i} href={f.url} title={f.name} meta="Tap to open" tag="Free" accent="var(--amber)"
                onClick={(e) => { e.preventDefault(); onOpenFile({ title: f.name, url: f.url, subject, topic: "", uniId: uni.id, uniName: uni.name, file: true, mime: f.mime || mimeFromName(f.name) }); }}
              />
            ))}
          </div>
        ) : (
          <p className="vg-note">The official syllabus file for this subject has not been added yet. If you have it, upload it and every student can open it here.</p>
        )}
        <button className="vg-btn vg-btn-ghost" onClick={onUpload}>Upload syllabus file</button>
        <div className="vg-label">Key topics</div>
        {topics.length > 0 ? (
          <ol className="vg-topics">{topics.map((t) => <li key={t}>{t}</li>)}</ol>
        ) : (
          <p className="vg-note">No topic list for this subject yet.</p>
        )}
        <button className="vg-btn" onClick={() => onOpenSubject(subject)}>Open notes and question papers</button>
      </div>
    </Sheet>
  );
}

function AboutView({ uni }) {
  return (
    <>
      <div className="vg-label">{uni.full}</div>
      <div className="vg-kv">
        <div className="vg-kv-row"><span>Type</span><span>{uni.type}</span></div>
        <div className="vg-kv-row"><span>Established</span><span>{uni.estd}</span></div>
        <div className="vg-kv-row"><span>{uni.nirf ? "NIRF rank" : "Category"}</span><span>{uni.nirf ? `#${uni.nirf}` : "State university"}</span></div>
        <div className="vg-kv-row"><span>City</span><span>{uni.city}</span></div>
        <div className="vg-kv-row"><span>Branches</span><span>{uni.branches.join(", ")}</span></div>
      </div>
      <div className="vg-label">Community</div>
      <div className="vg-stack">
        <LinkCard href={TELEGRAM_URL} title="Join the Telegram group" meta="Ask doubts and get updates" accent="var(--blue)" />
        <LinkCard href={TELEGRAM_URL} title="Suggest a college" meta="Tell us which college to add next" accent="var(--teal)" />
        <LinkCard href={TELEGRAM_URL} title="Report an issue" meta="Broken link or wrong info? Let us know" accent="var(--rose)" />
      </div>
    </>
  );
}

function SubjectScreen({ uni, year, sem, subject, uploadedNotes, loading, onUpload, onUploadPyq, initialSeg, library, onOpenNote, onOpenFile, onToggleSave, currentUserId, onDeleteNote, onReportNote }) {
  const [seg, setSeg] = useState(initialSeg || "notes");
  useEffect(() => { setSeg(initialSeg || "notes"); }, [subject, initialSeg]);
  const units = topicsFor(subject);
  const allUploads = uploadedNotes[`${uni.id}::${subject}`] || [];
  const mine = allUploads.filter((n) => n.type !== "pyq" && n.type !== "syllabus");
  const curated = PYQ_PAPERS.filter((q) => q.url && !isMessengerUrl(q.url) && String(q.subject).toLowerCase() === subject.toLowerCase())
    .map((q) => ({ name: `${q.subject} ${q.session || ""} ${q.year}`.replace(/\s+/g, " "), url: q.url, examYear: q.year, session: q.session || "", mime: mimeFromName(fileNameFromUrl(q.url)), type: "pyq", visibility: "public" }));
  const papers = [...curated, ...allUploads.filter((n) => n.type === "pyq")];
  const norm = (s) => String(s || "").toLowerCase();
  const unitSet = new Set(units.map(norm));
  const others = mine.filter((n) => !unitSet.has(norm(n.topic)));
  const upLabel = (n) => (n.visibility === "private" ? "Only you" : n.uploaderId === "official" ? "Official" : "Free");
  const extra = (n) => {
    if (n.local || (currentUserId && n.uploaderId === currentUserId)) return { onDelete: () => onDeleteNote(n) };
    if (currentUserId && n.id && n.uploaderId !== "official") return { onReport: () => onReportNote(n) };
    return {};
  };
  const mk = (title, url, topic) => ({ title, url, subject, topic: topic || "", uniId: uni.id, uniName: uni.name });
  const mkf = (n, topic) => ({ ...mk(n.name, n.url, topic), file: true, mime: n.mime || mimeFromName(n.name) });
  const saveProps = (item) => ({ onSave: () => onToggleSave(item), saved: library.some((i) => i.id === itemId("saved", item.url)) });

  return (
    <>
      <div className="vg-subject-head vg-subject-flex">
        <span className="vg-subj-ico big" style={{ "--accent": "var(--amber)" }}>{subjectEmoji(subject)}</span>
        <div>
          <div className="vg-sub-meta">{getSemester(year, sem).label} · {uni.name}</div>
          <h1 className="vg-h2">{subject}</h1>
        </div>
      </div>
      <Segmented items={[{ id: "notes", label: "Notes" }, { id: "pyqs", label: "PYQs" }, { id: "tests", label: "Test Series" }]} active={seg} onChange={setSeg} />

      {seg === "notes" && (
        <>
          {loading && <div className="vg-loading">Loading saved notes…</div>}
          {units.length > 0 && <div className="vg-label">Topics</div>}
          <div className="vg-list">
            {units.map((u, i) => {
              const topicNotes = mine.filter((n) => norm(n.topic) === norm(u));
              const globals = (GLOBAL_NOTES[subject] || []).filter((g) => norm(g.topic) === norm(u) && g.url && !isMessengerUrl(g.url));
              return (
                <div key={u} className="vg-unit">
                  <div className="vg-unit-title"><span className="vg-unit-num">{i + 1}</span><span>{u}</span></div>
                  <div className="vg-stack">
                    {topicNotes.map((n, k) => (
                      <LinkCard key={`u${k}`} href={n.url} title={n.name} meta="Uploaded by a student" tag={upLabel(n)} accent="var(--gold)" onClick={(e) => { e.preventDefault(); onOpenFile(mkf(n, u)); }} {...saveProps(mkf(n, u))} {...extra(n)} />
                    ))}
                    {globals.map((g, k) => (
                      <LinkCard key={`g${k}`} href={g.url} title={g.title} meta={g.desc} tag="Free" accent="var(--gold)" onClick={isFileUrl(g.url) ? (e) => { e.preventDefault(); onOpenFile({ ...mk(g.title, g.url, u), file: true, mime: mimeFromName(fileNameFromUrl(g.url)) }); } : () => onOpenNote(mk(g.title, g.url, u))} {...saveProps(mk(g.title, g.url, u))} />
                    ))}
                    {!globals.length && !topicNotes.length && <p className="vg-note">No note uploaded for this topic yet. Be the first: use the upload button below.</p>}
                  </div>
                </div>
              );
            })}
          </div>

          {others.length > 0 && (
            <>
              <div className="vg-label">More uploads</div>
              <div className="vg-stack">
                {others.map((n, k) => (
                  <LinkCard key={k} href={n.url} title={n.name} meta={n.topic ? `Topic: ${n.topic}` : "Uploaded by a student"} tag={upLabel(n)} accent="var(--gold)" onClick={(e) => { e.preventDefault(); onOpenFile(mkf(n, n.topic)); }} {...saveProps(mkf(n, n.topic))} {...extra(n)} />
                ))}
              </div>
            </>
          )}
          <UploadCta title={`Upload notes for ${subject}`} text="Help other students. Your file will be free to read." onClick={onUpload} />
        </>
      )}

      {seg === "pyqs" && (
        <>
          {loading && <div className="vg-loading">Loading papers…</div>}
          {pyqYears().map((y) => {
            const list = papers.filter((q) => Number(q.examYear) === y);
            return (
              <div key={y} className="vg-unit vg-section-gap">
                <div className="vg-unit-title"><span>{y}</span></div>
                <div className="vg-stack">
                  {list.length ? list.map((q, k) => {
                    const item = { ...mk(`${subject} ${q.session ? q.session + " " : ""}${y} question paper`, q.url, ""), file: true, mime: q.mime || mimeFromName(q.name) };
                    return (
                      <LinkCard
                        key={k} href={q.url} title={`${q.session ? q.session + " " : ""}${y} question paper`} meta={q.visibility === "private" ? "Only you" : "Tap to open"} tag={upLabel(q)} accent="var(--amber)"
                        onClick={(e) => { e.preventDefault(); onOpenFile(item); }} {...saveProps(item)} {...extra(q)}
                      />
                    );
                  }) : <p className="vg-note">Not uploaded yet.</p>}
                </div>
              </div>
            );
          })}
          <UploadCta title="Upload a question paper" text="Have a paper from any of these years? Add it so everyone can open it." onClick={onUploadPyq} />
        </>
      )}

      {seg === "tests" && (
        <>
          <div className="vg-label">Mock test platforms</div>
          <div className="vg-stack">
            {TEST_SERIES_LINKS.map((r, i) => (
              <LinkCard key={i} href={r.url} title={r.name} meta={`${r.platform} · ${r.subject}`} accent="var(--violet)" />
            ))}
          </div>
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------
// Small, safe markdown renderer for AI answers (no HTML injection: everything is React elements).
function renderInline(text, keyBase) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0;
  let m;
  let n = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    const key = `${keyBase}-${n++}`;
    if (t.indexOf("**") === 0) out.push(<strong key={key}>{t.slice(2, -2)}</strong>);
    else if (t.charAt(0) === "`") out.push(<code key={key} className="vg-code-inline">{t.slice(1, -1)}</code>);
    else out.push(<em key={key}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function MarkdownLite({ text }) {
  const lines = String(text || "").split("\n");
  const blocks = [];
  const isBullet = (l) => /^\s*[-*•]\s+/.test(l);
  const isNumber = (l) => /^\s*\d+[.)]\s+/.test(l);
  const isTable = (l) => /^\s*\|.*\|\s*$/.test(l);
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      const code = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) { code.push(lines[i]); i++; }
      i++;
      blocks.push(<pre key={k++} className="vg-pre"><code>{code.join("\n")}</code></pre>);
      continue;
    }
    if (isTable(line)) {
      const rows = [];
      while (i < lines.length && isTable(lines[i])) { rows.push(lines[i]); i++; }
      const cells = rows
        .filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r))
        .map((r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()));
      if (cells.length) {
        const key = k++;
        blocks.push(
          <div key={key} className="vg-table-wrap">
            <table>
              <thead><tr>{cells[0].map((c, j) => <th key={j}>{renderInline(c, `${key}h${j}`)}</th>)}</tr></thead>
              <tbody>{cells.slice(1).map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{renderInline(c, `${key}r${ri}c${j}`)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
      }
      continue;
    }
    if (isBullet(line) || isNumber(line)) {
      const ordered = isNumber(line);
      const items = [];
      while (i < lines.length && (ordered ? isNumber(lines[i]) : isBullet(lines[i]))) {
        items.push(lines[i].replace(ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/, ""));
        i++;
      }
      const key = k++;
      const li = items.map((x, j) => <li key={j}>{renderInline(x, `${key}-${j}`)}</li>);
      blocks.push(ordered ? <ol key={key}>{li}</ol> : <ul key={key}>{li}</ul>);
      continue;
    }
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h) {
      const key = k++;
      blocks.push(<div key={key} className="vg-md-h">{renderInline(h[1], `${key}`)}</div>);
      i++;
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const para = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^```/.test(lines[i]) && !isBullet(lines[i]) && !isNumber(lines[i]) && !isTable(lines[i]) && !/^#{1,4}\s/.test(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    const key = k++;
    blocks.push(<p key={key}>{renderInline(para.join(" "), `${key}`)}</p>);
  }
  return <>{blocks}</>;
}

function aiErrorText(status, body) {
  let msg = "";
  try { msg = JSON.parse(body).error || ""; } catch (e) { msg = ""; }
  if (msg) return msg;
  if (status === 401) return "Please sign in again to use the study assistant.";
  if (status === 429) return "You've asked a lot in the last hour. Please try again in a little while.";
  return "The study assistant is busy right now. Please try again.";
}

function AssistantSheet({ open, onClose, uni, branch, year, sem, subject, getToken }) {
  const [messages, setMessages] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("lms_chat") || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (e) { return []; }
  });
  const [input, setInput] = useState("");
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(-1);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem("lms_chat", JSON.stringify(messages.slice(-30).map((m) => ({ role: m.role, content: m.content, error: m.error || undefined })))); } catch (e) { /* ignore */ }
  }, [messages]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, open]);

  function setLast(content, isError) {
    setMessages((cur) => {
      const c = cur.slice();
      c[c.length - 1] = { role: "assistant", content, ...(isError ? { error: true } : {}) };
      return c;
    });
  }

  async function send(textArg, base, imgArg) {
    const text = (typeof textArg === "string" ? textArg : input).trim();
    const useImage = imgArg !== undefined ? imgArg : image;
    if ((!text && !useImage) || busy) return;
    const userMsg = { role: "user", content: text || "Please read the question in this photo and solve or explain it.", image: useImage || undefined };
    const history = [...(base || messages), userMsg];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setImage(null);
    if (inputRef.current) inputRef.current.style.height = "auto";
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let reply = "";
    let timedOut = false;
    // If the server sends nothing at all for a minute, give up instead of spinning forever.
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, 60000);
    try {
      if (AI_ENDPOINT) {
        const token = getToken ? await getToken() : null;
        const payload = history.filter((m) => !m.error).slice(-20).map((m, idx, arr) => {
          const o = { role: m.role, content: m.content };
          if (m.image && idx === arr.length - 1) o.image = m.image;
          return o;
        });
        const res = await fetch(AI_ENDPOINT, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({
            messages: payload,
            context: uni ? { college: uni.name, branch: uni.id === "rgpv" ? branch : "", year, semester: sem, subject: subject || "" } : {},
          }),
        });
        if (!res.ok) throw new Error(aiErrorText(res.status, await res.text()));
        if (res.body && res.body.getReader) {
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          for (;;) {
            const { done, value } = await reader.read();
            clearTimeout(timer);
            if (done) break;
            reply += dec.decode(value, { stream: true });
            setLast(reply);
          }
        } else {
          reply = await res.text();
          setLast(reply);
        }
        if (!reply.trim()) setLast("I couldn't come up with an answer. Please try asking again.", true);
      } else {
        await new Promise((r) => setTimeout(r, 300));
        setLast(localAnswer(text));
      }
    } catch (e) {
      if (e && e.name === "AbortError") {
        if (timedOut && !reply.trim()) setLast("The study assistant took too long to answer. Please try again.", true);
        else if (!reply.trim()) setLast("Stopped.", true);
      } else if (e instanceof TypeError) {
        setLast("Couldn't reach the study assistant. Check your internet connection and try again.", true);
      } else {
        setLast(e && e.message ? e.message : "I couldn't reach the study assistant. Please try again.", true);
      }
    } finally {
      clearTimeout(timer);
      setBusy(false);
      abortRef.current = null;
    }
  }

  function stop() { if (abortRef.current) abortRef.current.abort(); }

  function retry() {
    if (busy) return;
    const idx = messages.length - 1;
    const userMsg = messages[idx - 1];
    if (!userMsg || userMsg.role !== "user") return;
    send(userMsg.content, messages.slice(0, idx - 1), userMsg.image || null);
  }

  function newChat() {
    stop();
    setMessages([]);
    setInput("");
    setImage(null);
  }

  function pickImage(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f || f.type.indexOf("image/") !== 0) return;
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      setImage(c.toDataURL("image/jpeg", 0.82));
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }

  function copyText(text, idx) {
    try {
      navigator.clipboard.writeText(text);
      setCopied(idx);
      setTimeout(() => setCopied(-1), 1500);
    } catch (e) { /* clipboard unavailable */ }
  }

  const suggestions = subject
    ? [`Explain ${subject} unit by unit`, `Important questions of ${subject}`, `Quiz me on ${subject}`, `Short revision notes of ${subject}`]
    : ["Explain deadlock with an example", "Important questions of DBMS", "Quiz me on Operating Systems", "How do I prepare in 3 days?"];

  return (
    <Sheet open={open} onClose={onClose} tall title="Study buddy" subtitle="Ask any doubt">
      <div className="vg-chat" ref={scrollRef}>
        <div className="vg-msg vg-msg-ai">
          <p>Hi! I'm your study buddy. Ask me any doubt: explain a topic, solve a numerical, fix your code, make short notes, get important questions or a quick quiz. You can also send a photo of a question. Hindi, English or Hinglish, as you like.</p>
        </div>
        {messages.map((m, i) => (
          <React.Fragment key={i}>
            <div className={cx("vg-msg", m.role === "user" ? "vg-msg-user" : "vg-msg-ai")}>
              {m.image && <img className="vg-msg-img" src={m.image} alt="Your question" />}
              {m.role === "user" ? m.content : m.content ? <MarkdownLite text={m.content} /> : <span className="vg-dots"><span /><span /><span /></span>}
            </div>
            {m.role === "assistant" && m.content && !(busy && i === messages.length - 1) && (
              m.error
                ? (i === messages.length - 1 && <button className="vg-textbtn vg-msg-tool" onClick={retry}>Try again</button>)
                : <button className="vg-textbtn vg-msg-tool" onClick={() => copyText(m.content, i)}>{copied === i ? "Copied" : "Copy"}</button>
            )}
          </React.Fragment>
        ))}
      </div>
      {messages.length === 0 && (
        <div className="vg-suggest">
          {suggestions.map((s) => (
            <button key={s} className="vg-chip" style={{ height: 36, fontSize: 13 }} onClick={() => send(s)}>{s}</button>
          ))}
        </div>
      )}
      {messages.length > 0 && !busy && <button className="vg-textbtn vg-newchat" onClick={newChat}>New chat</button>}
      {image && (
        <div className="vg-attach-prev">
          <img src={image} alt="Attached question" />
          <button className="vg-icon-btn" style={{ width: 32, height: 32 }} onClick={() => setImage(null)} aria-label="Remove photo"><Icon name="close" size={14} /></button>
        </div>
      )}
      <div className="vg-compose">
        <label className="vg-icon-btn vg-attach" aria-label="Attach a photo of a question">
          <input type="file" accept="image/*" onChange={pickImage} hidden />
          <Icon name="paperclip" size={20} />
        </label>
        <textarea
          ref={inputRef} rows={1} value={input} aria-label="Your question" placeholder="Ask your doubt"
          onChange={(e) => { setInput(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px"; }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
        />
        {busy ? (
          <button className="vg-send" onClick={stop} aria-label="Stop"><Icon name="stop" size={18} fill /></button>
        ) : (
          <button className="vg-send" onClick={() => send()} disabled={!input.trim() && !image} aria-label="Send"><Icon name="send" size={20} /></button>
        )}
      </div>
    </Sheet>
  );
}

function AuthForm({ onSignedIn }) {
  const [method, setMethod] = useState("google");
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [confirmResult, setConfirmResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const recaptchaRef = useRef(null);

  useEffect(() => () => {
    if (recaptchaRef.current) { try { recaptchaRef.current.clear(); } catch (e) { /* ignore */ } }
  }, []);

  async function run(fn) {
    if (!FIREBASE_ENABLED) {
      setError("Sign-in isn't set up yet. The site owner needs to add the Firebase config at the top of the code.");
      return;
    }
    setBusy(true); setError(""); setInfo("");
    try {
      const fb = await getFirebase();
      await fn(fb);
    } catch (e) {
      setError(authMsg(e));
    } finally {
      setBusy(false);
    }
  }

  function signInGoogle() {
    run(async (fb) => {
      const provider = new fb.GoogleAuthProvider();
      try {
        await fb.signInWithPopup(fb.auth, provider);
        onSignedIn();
      } catch (e) {
        if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) {
          await fb.signInWithRedirect(fb.auth, provider); // phones and in-app browsers
          return;
        }
        throw e;
      }
    });
  }

  function submitEmail() {
    if (!email.trim() || !password) { setError("Enter your email and password."); return; }
    run(async (fb) => {
      if (mode === "signup") await fb.createUserWithEmailAndPassword(fb.auth, email.trim(), password);
      else await fb.signInWithEmailAndPassword(fb.auth, email.trim(), password);
      onSignedIn();
    });
  }

  function resetPassword() {
    if (!email.trim()) { setError("Type your email above first."); return; }
    run(async (fb) => {
      await fb.sendPasswordResetEmail(fb.auth, email.trim());
      setInfo("Password reset email sent. Check your inbox.");
    });
  }

  function sendOtp() {
    run(async (fb) => {
      try {
        if (!recaptchaRef.current) recaptchaRef.current = new fb.RecaptchaVerifier(fb.auth, "vg-recaptcha", { size: "invisible" });
        const result = await fb.signInWithPhoneNumber(fb.auth, phone.trim(), recaptchaRef.current);
        setConfirmResult(result);
        setOtpSent(true);
      } catch (e) {
        if (recaptchaRef.current) { try { recaptchaRef.current.clear(); } catch (err) { /* ignore */ } recaptchaRef.current = null; }
        throw e;
      }
    });
  }

  function verifyOtp() {
    run(async () => {
      await confirmResult.confirm(otp.trim());
      onSignedIn();
    });
  }

  return (
    <div className="vg-form">
        {!FIREBASE_ENABLED && <p className="vg-note">Sign-in isn't set up yet. The site owner needs to add the Firebase config at the top of the code.</p>}
        <Segmented items={[{ id: "google", label: "Google" }, { id: "email", label: "Email" }, ...(ENABLE_PHONE_LOGIN ? [{ id: "phone", label: "Phone" }] : [])]} active={method} onChange={(m) => { setMethod(m); setError(""); setInfo(""); }} />

        {method === "google" && (
          <button className="vg-btn vg-btn-google" onClick={signInGoogle} disabled={busy}>{busy ? "Signing in…" : "Continue with Google"}</button>
        )}

        {method === "email" && (
          <>
            <Segmented items={[{ id: "signin", label: "Sign in" }, { id: "signup", label: "Sign up" }]} active={mode} onChange={setMode} />
            <label className="vg-field" htmlFor="vg-email">Email</label>
            <input id="vg-email" className="vg-input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            <label className="vg-field" htmlFor="vg-pass">Password</label>
            <input id="vg-pass" className="vg-input" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" />
            <button className="vg-btn" onClick={submitEmail} disabled={busy}>{busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}</button>
            {mode === "signin" && <button className="vg-textbtn" onClick={resetPassword} disabled={busy}>Forgot password?</button>}
          </>
        )}

        {method === "phone" && (
          <>
            <label className="vg-field" htmlFor="vg-phone">Phone number with country code</label>
            <input id="vg-phone" className="vg-input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91XXXXXXXXXX" disabled={otpSent} />
            {!otpSent ? (
              <button className="vg-btn" onClick={sendOtp} disabled={busy}>{busy ? "Sending…" : "Send OTP"}</button>
            ) : (
              <>
                <label className="vg-field" htmlFor="vg-otp">OTP</label>
                <input id="vg-otp" className="vg-input" type="text" inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit code" />
                <button className="vg-btn" onClick={verifyOtp} disabled={busy}>{busy ? "Verifying…" : "Verify and sign in"}</button>
              </>
            )}
            <p className="vg-note">Real SMS needs Firebase's paid Blaze plan. On the free plan only test numbers registered in the console work.</p>
          </>
        )}

        <div id="vg-recaptcha" />
        {info && <p className="vg-note" style={{ color: "var(--teal)" }}>{info}</p>}
        {error && <div className="vg-error">{error}</div>}
    </div>
  );
}

function UploadSheet({ open, onClose, onUpload, defaults }) {
  const first = YEARS_DATA[0].semesters[0];
  const [uniId, setUniId] = useState(ALL_COLLEGES[0].id);
  const [year, setYear] = useState(1);
  const [sem, setSem] = useState(first.sem);
  const [subject, setSubject] = useState(first.subjects[0]);
  const [branch, setBranch] = useState("cse");
  const [kind, setKind] = useState("note");
  const [examYear, setExamYear] = useState(pyqYears()[0]);
  const [session, setSession] = useState("June");
  const [topic, setTopic] = useState("");
  const [visibility, setVisibility] = useState("public");
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!open) return;
    const d = defaults || {};
    const y = d.year || 1;
    const yd = YEARS_DATA.find((x) => x.year === y);
    const sd = yd.semesters.find((x) => x.sem === d.sem) || yd.semesters[0];
    const u = d.uniId || ALL_COLLEGES[0].id;
    const b = d.branch || "cse";
    const list = subjectsFor(u, b, y, sd.sem);
    setUniId(u); setBranch(b); setYear(y); setSem(sd.sem);
    setSubject(d.subject && list.includes(d.subject) ? d.subject : list[0]);
    setKind(d.kind || "note"); setExamYear(pyqYears()[0]); setSession("June");
    setTopic(""); setFile(null); setError(""); setProgress(0); setSaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const yearData = YEARS_DATA.find((y) => y.year === year);
  const subjectList = subjectsFor(uniId, branch, year, sem);

  function changeUni(v) { setUniId(v); setSubject(subjectsFor(v, branch, year, sem)[0]); }
  function changeBranch(v) { setBranch(v); setSubject(subjectsFor(uniId, v, year, sem)[0]); }
  function changeYear(v) {
    const y = Number(v);
    const sm = YEARS_DATA.find((x) => x.year === y).semesters[0].sem;
    setYear(y); setSem(sm); setSubject(subjectsFor(uniId, branch, y, sm)[0]);
  }
  function changeSem(v) {
    const sm = Number(v);
    setSem(sm); setSubject(subjectsFor(uniId, branch, year, sm)[0]);
  }
  function handleFile(e) {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (!fileAllowed(f)) { setError("This file type isn't supported. Use PDF, Word, PowerPoint, Excel, image, text or zip."); setFile(null); return; }
    if (f.size > 20 * 1024 * 1024) { setError("That file is over 20 MB. Please choose a smaller PDF."); setFile(null); return; }
    setError(""); setFile(f);
  }
  async function submit() {
    if (!file) { setError("Choose a PDF first."); return; }
    if (kind === "note" && !topic.trim()) { setError("Type the topic name."); return; }
    setSaving(true); setError(""); setProgress(0);
    try {
      await onUpload({ uniId, year, sem, subject, topic: kind === "note" ? topic.trim() : "", visibility, file, kind, examYear, session }, setProgress);
    } catch (e) {
      setError(e && e.message ? e.message : "Upload failed. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title={kind === "pyq" ? "Upload a question paper" : kind === "syllabus" ? "Upload a syllabus" : "Upload your notes"} subtitle="Contribute">
      <div className="vg-sheet-body">
        <Segmented items={[{ id: "note", label: "Notes" }, { id: "pyq", label: "Question paper" }, { id: "syllabus", label: "Syllabus" }]} active={kind} onChange={setKind} />
        <label className="vg-field" htmlFor="up-uni">University</label>
        <select id="up-uni" className="vg-input" value={uniId} onChange={(e) => changeUni(e.target.value)}>
          {ALL_COLLEGES.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <label className="vg-field" htmlFor="up-year">Year</label>
        <select id="up-year" className="vg-input" value={year} onChange={(e) => changeYear(e.target.value)}>
          {YEARS_DATA.map((y) => <option key={y.year} value={y.year}>{y.label}</option>)}
        </select>
        <label className="vg-field" htmlFor="up-sem">Semester</label>
        <select id="up-sem" className="vg-input" value={sem} onChange={(e) => changeSem(e.target.value)}>
          {yearData.semesters.map((s) => <option key={s.sem} value={s.sem}>{s.label}</option>)}
        </select>
        {uniId === "rgpv" && year >= 2 && (
          <>
            <label className="vg-field" htmlFor="up-branch">Branch</label>
            <select id="up-branch" className="vg-input" value={branch} onChange={(e) => changeBranch(e.target.value)}>
              {RGPV_BRANCHES.map((b) => <option key={b.id} value={b.id}>{b.full}</option>)}
            </select>
          </>
        )}
        <label className="vg-field" htmlFor="up-sub">Subject</label>
        <select id="up-sub" className="vg-input" value={subject} onChange={(e) => setSubject(e.target.value)}>
          {subjectList.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {kind === "note" ? (
          <>
            <label className="vg-field" htmlFor="up-topic">Topic name</label>
            <input id="up-topic" className="vg-input" type="text" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Binary Search Trees" />
            {topicsFor(subject).length > 0 && (
              <div className="vg-wrapchips">
                {topicsFor(subject).map((t) => <button key={t} type="button" className="vg-mini" onClick={() => setTopic(t)}>{t}</button>)}
              </div>
            )}
          </>
        ) : kind === "syllabus" ? (
          <p className="vg-note">Upload the official syllabus of the subject chosen above (PDF or photo). Every student will be able to open it inside the app.</p>
        ) : (
          <>
            <label className="vg-field" htmlFor="up-eyear">Exam year</label>
            <select id="up-eyear" className="vg-input" value={examYear} onChange={(e) => setExamYear(Number(e.target.value))}>
              {pyqYears().map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <label className="vg-field" htmlFor="up-session">Exam session</label>
            <select id="up-session" className="vg-input" value={session} onChange={(e) => setSession(e.target.value)}>
              <option value="June">June</option>
              <option value="December">December</option>
            </select>
          </>
        )}
        <div className="vg-field">Who can see it</div>
        <Segmented items={[{ id: "public", label: "Public" }, { id: "private", label: "Only me" }]} active={visibility} onChange={setVisibility} />
        <p className="vg-note">Public uploads are free for everyone. A public upload can't be made private later.</p>
        <div className="vg-field">File</div>
        <label className="vg-drop">
          <input type="file" accept={FILE_ACCEPT} onChange={handleFile} hidden />
          {file ? file.name : "Tap to choose a file: PDF, Word, PPT, Excel, image, text or zip (max 20 MB)"}
        </label>
        {saving && FIREBASE_ENABLED && <div className="vg-progress" aria-label="Upload progress"><div style={{ width: `${progress}%` }} /></div>}
        {error && <div className="vg-error">{error}</div>}
        <p className="vg-note">
          {FIREBASE_ENABLED ? "Saved to the shared database. Every visitor can read public notes." : "Demo mode: your file stays in this browser tab only until Firebase is configured."}
        </p>
        <button className="vg-btn" onClick={submit} disabled={saving}>{saving ? "Uploading…" : "Upload"}</button>
      </div>
    </Sheet>
  );
}

function SplashScreen({ onSkip }) {
  const d = (style, ch) => <span className="vg-doodle" style={style} aria-hidden="true">{ch}</span>;
  return (
    <div className="vg-root">
      <style>{CSS}</style>
      <div className="vg-bg" aria-hidden="true" />
      <div className="vg-splashscr" onClick={onSkip} role="presentation">
        {d({ top: "10%", left: "9%", fontSize: 58, transform: "rotate(-10deg)" }, "∑")}
        {d({ top: "16%", right: "10%", fontSize: 50, transform: "rotate(12deg)" }, "π")}
        {d({ bottom: "22%", left: "12%", fontSize: 46, transform: "rotate(8deg)" }, "√x")}
        {d({ bottom: "16%", right: "9%", fontSize: 54, transform: "rotate(-8deg)" }, "∫")}
        <div className="vg-splash-logo"><Logo size={64} idSuffix="splash" /></div>
        <div className="vg-splash-name">Last Moment Study</div>
        <div className="vg-splash-tag">Notes, PYQs and test series for B.Tech students. All free.</div>
        <div className="vg-splash-bar"><div /></div>
      </div>
    </div>
  );
}

// Shows a PDF page by page inside the app. Android phones can't preview PDFs in a frame,
// so pdf.js (loaded only when a PDF is opened) draws the pages on canvases.
function PdfPages({ url }) {
  const boxRef = useRef(null);
  const [status, setStatus] = useState("loading");
  const [pages, setPages] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let doc = null;
    let observer = null;
    (async () => {
      try {
        const pdfjs = await dyn("pdfjs-dist/legacy/build/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"; // copied to public/pdfjs by scripts/copy-pdfjs.mjs
        doc = await pdfjs.getDocument({ url, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" }).promise;
        if (cancelled) { doc.destroy(); return; }
        const box = boxRef.current;
        if (!box) return;
        const first = await doc.getPage(1);
        const v1 = first.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = box.clientWidth || 340;
        box.innerHTML = "";
        const holders = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const holder = document.createElement("div");
          holder.className = "vg-pdf-page";
          holder.style.aspectRatio = `${v1.width} / ${v1.height}`;
          holder.dataset.page = String(n);
          box.appendChild(holder);
          holders.push(holder);
        }
        const started = new Set();
        const renderPage = async (n, holder) => {
          if (started.has(n)) return;
          started.add(n);
          try {
            const page = n === 1 ? first : await doc.getPage(n);
            const base = page.getViewport({ scale: 1 });
            const vp = page.getViewport({ scale: (width / base.width) * dpr });
            const canvas = document.createElement("canvas");
            canvas.width = Math.floor(vp.width);
            canvas.height = Math.floor(vp.height);
            canvas.style.width = "100%";
            canvas.style.height = "auto";
            canvas.style.display = "block";
            await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
            if (cancelled) return;
            holder.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
            holder.appendChild(canvas);
          } catch (e) { /* this page could not be drawn: leave it blank */ }
        };
        observer = new IntersectionObserver((entries) => {
          entries.forEach((en) => { if (en.isIntersecting) renderPage(Number(en.target.dataset.page), en.target); });
        }, { rootMargin: "800px 0px" });
        holders.forEach((h) => observer.observe(h));
        setPages(doc.numPages);
        setStatus("ready");
      } catch (e) {
        if (!cancelled) setStatus("failed");
      }
    })();
    return () => {
      cancelled = true;
      if (observer) observer.disconnect();
      if (doc) { try { doc.destroy(); } catch (e) { /* ignore */ } }
    };
  }, [url]);
  return (
    <div className="vg-pdf">
      {status === "loading" && <div className="vg-loading">Opening the document…</div>}
      {status === "failed" && <div className="vg-error">This PDF can't be shown inside the app. Use Open or Save to phone below.</div>}
      <div ref={boxRef} className="vg-pdf-pages" />
      {status === "ready" && <p className="vg-note" style={{ textAlign: "center" }}>{pages} page{pages === 1 ? "" : "s"}</p>}
    </div>
  );
}

function FileViewer({ view, onClose }) {
  const item = view && view.item;
  const name = item ? item.title : "";
  const ready = view && view.phase === "ready";
  const kind = ready ? kindOf(view.mime) : "other";
  return (
    <Sheet open={!!view} onClose={onClose} tall title={ready ? name : "Opening note"} subtitle={ready ? "Downloaded" : view && view.phase === "error" ? "Couldn't download" : "Downloading"}>
      <div className="vg-sheet-body">
        {view && view.phase === "downloading" && (
          <>
            <div className="vg-dl-name">{name}</div>
            <div className="vg-progress" aria-label="Download progress"><div style={{ width: `${view.progress || 6}%` }} /></div>
            <p className="vg-note">Downloading{view.progress ? ` ${view.progress}%` : ""}. The note opens by itself when the download finishes.</p>
          </>
        )}
        {view && view.phase === "error" && (
          <>
            <div className="vg-error">The note couldn't be downloaded inside the app. Your internet may have dropped, or the file server needs CORS set up by the site owner.</div>
            <a className="vg-btn" href={item.url} target="_blank" rel="noopener noreferrer">Open the link directly</a>
          </>
        )}
        {ready && (
          <>
            {kind === "image" && <img className="vg-img" src={view.blobUrl} alt={name} />}
            {kind === "pdf" && <PdfPages url={view.blobUrl} />}
            {kind === "text" && <iframe className="vg-frame" src={view.blobUrl} title={name} />}
            {kind === "other" && <div className="vg-empty"><b>Downloaded</b>This file type opens in another app on your phone. Tap Open, or save it to your phone.</div>}
            <a className="vg-btn" href={view.blobUrl} target="_blank" rel="noopener noreferrer">Open</a>
            <a className="vg-btn vg-btn-ghost" href={view.blobUrl} download={name}>Save to phone</a>
          </>
        )}
      </div>
    </Sheet>
  );
}

function CreditFooter() {
  return (
    <footer className="vg-credit">
      <div className="vg-credit-rule" aria-hidden="true" />
      <div className="vg-credit-logo"><Logo size={22} idSuffix="credit" /> Last Moment Study</div>
      <p className="vg-credit-line">Made for the student who opens the book the night before. Study smart, and all the best for your exams.</p>
      <p className="vg-credit-by">This website is developed by <span>Mishra Pranay</span></p>
    </footer>
  );
}

function ConfirmSheet({ confirm, onClose }) {
  return (
    <Sheet open={!!confirm} onClose={onClose} title={confirm ? confirm.title : ""} subtitle="Please confirm">
      <div className="vg-sheet-body">
        {confirm && <p className="vg-note" style={{ fontSize: 14.5 }}>{confirm.text}</p>}
        <button className="vg-btn vg-btn-danger" onClick={() => { const f = confirm.onYes; onClose(); f(); }}>{confirm ? confirm.yes : ""}</button>
        <button className="vg-btn vg-btn-ghost" onClick={onClose}>Cancel</button>
      </div>
    </Sheet>
  );
}

const REPORT_REASONS = ["Wrong subject or topic", "Copyrighted or not the uploader's own work", "Inappropriate or unsafe", "Spam or a broken file"];
function ReportSheet({ item, onPick, onClose }) {
  return (
    <Sheet open={!!item} onClose={onClose} title="Report this upload" subtitle="Help keep notes clean">
      <div className="vg-sheet-body">
        <p className="vg-note">Why are you reporting it?</p>
        {REPORT_REASONS.map((r) => (
          <button key={r} className="vg-btn vg-btn-ghost" style={{ marginTop: 0 }} onClick={() => onPick(item, r)}>{r}</button>
        ))}
      </div>
    </Sheet>
  );
}

function LegalSheet({ open, onClose }) {
  const [tab, setTab] = useState("privacy");
  return (
    <Sheet open={open} onClose={onClose} tall title="Privacy and Terms" subtitle="Last Moment Study">
      <div className="vg-sheet-body vg-legal">
        <Segmented items={[{ id: "privacy", label: "Privacy" }, { id: "terms", label: "Terms" }]} active={tab} onChange={setTab} />
        {tab === "privacy" ? (
          <>
            <p><b>What we collect.</b> Your sign-in details (name, email or phone number from Google or Firebase Authentication), the notes and question papers you upload, and the list of notes you download or save. Questions you ask the study assistant are sent to our AI provider to produce an answer.</p>
            <p><b>Where it is stored.</b> In Google Firebase (authentication, database and file storage). Some small things (your branch, study streak and chat history) are kept only on your own device.</p>
            <p><b>Who can see it.</b> Public uploads are visible to every user. Private uploads are hidden from other users. Your Downloads and Saved lists are visible only to you. We do not sell your data or show ads.</p>
            <p><b>Your control.</b> You can delete any of your uploads, and you can delete your whole account (with your uploads, Downloads and Saved notes) from Profile.</p>
            <p><b>Students under 18.</b> Please use the app with a parent or guardian's permission.</p>
            <p><b>Contact.</b> Questions or removal requests: use the Telegram link in the app.</p>
          </>
        ) : (
          <>
            <p><b>Use it for studying.</b> The app is a free study helper for students.</p>
            <p><b>What you upload.</b> Upload only notes and papers you made yourself or have permission to share. Do not upload copyrighted books, paid material, anything harmful or anything that is not study related. You are responsible for what you upload.</p>
            <p><b>Removal.</b> Anyone can report an upload. We may remove content or accounts that break these rules. If you own material that was uploaded without your permission, contact us through the Telegram link and we will remove it.</p>
            <p><b>AI answers.</b> The study assistant can make mistakes. Check important answers with your textbook or teacher.</p>
            <p><b>No guarantee.</b> Syllabus lists and subject details are collected from public sources and may change. Always confirm with your university. The app is provided as it is, without any guarantee.</p>
          </>
        )}
      </div>
    </Sheet>
  );
}

function ProfileView({ user, library, onSignOut, onToggleSave, onOpenFile, installEvt, onInstall, onLegal, onDeleteAccount }) {
  const [seg, setSeg] = useState("downloads");
  const name = user ? user.displayName || (user.email ? user.email.split("@")[0] : "") || user.phoneNumber || "Student" : "Guest";
  const contact = user ? user.email || user.phoneNumber || "" : "Demo mode";
  const notesOnly = library.filter((i) => !isMessengerUrl(i.url));
  const downloads = notesOnly.filter((i) => i.kind === "download");
  const saved = notesOnly.filter((i) => i.kind === "saved");
  const list = seg === "downloads" ? downloads : saved;
  return (
    <>
      <div className="vg-headcard" style={{ "--accent": "var(--amber)" }}>
        <span className="vg-avatar">{name.charAt(0).toUpperCase()}</span>
        <div>
          <div className="vg-head-name">{name}</div>
          {contact && <div className="vg-head-meta">{contact}</div>}
        </div>
      </div>
      {!user && <p className="vg-note">Demo mode: sign-in and cloud saving turn on once Firebase is configured. Items below last only until you close this tab.</p>}
      <Segmented items={[{ id: "downloads", label: `Downloads (${downloads.length})` }, { id: "saved", label: `Saved (${saved.length})` }]} active={seg} onChange={setSeg} />
      <p className="vg-caption">{seg === "downloads" ? "Notes you opened or downloaded. Kept in your account on every device." : "Notes you bookmarked. Tap the bookmark on any note to save it here."}</p>
      {list.length ? (
        <div className="vg-stack">
          {list.map((i) => (
            <LinkCard
              key={i.id} href={i.url} title={i.title} accent="var(--gold)"
              meta={[i.subject, i.topic, i.uniName, fmtDate(i.ts)].filter(Boolean).join(" · ")}
              onClick={i.file || isFileUrl(i.url) ? (e) => { e.preventDefault(); onOpenFile({ ...i, file: true, mime: i.mime || mimeFromName(fileNameFromUrl(i.url) || i.title) }); } : undefined}
              onSave={() => onToggleSave(i)} saved={library.some((x) => x.id === itemId("saved", i.url))}
            />
          ))}
        </div>
      ) : (
        <div className="vg-empty"><b>{seg === "downloads" ? "No downloads yet" : "Nothing saved yet"}</b>{seg === "downloads" ? "Notes you open will show up here." : "Tap the bookmark next to a note to keep it here."}</div>
      )}
      <div className="vg-label">Community</div>
      <a className="vg-tg" style={{ marginBottom: 0 }} href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer">
        <span className="vg-tg-ico"><Icon name="telegram" size={24} /></span>
        <span className="vg-tg-main">
          <div className="vg-tg-t">Join our Telegram</div>
          <div className="vg-tg-m">Ask doubts and get new notes first</div>
        </span>
        <span className="vg-tg-join">Join</span>
      </a>
      {installEvt && <button className="vg-btn" style={{ marginTop: 18 }} onClick={onInstall}>Install the app on your phone</button>}
      <div className="vg-label">About</div>
      <button className="vg-row" onClick={onLegal}>
        <span className="vg-row-main"><span className="vg-row-title">Privacy Policy and Terms</span></span>
        <Icon name="chevron" size={18} />
      </button>
      {user && <button className="vg-btn vg-btn-ghost" style={{ marginTop: 24 }} onClick={onSignOut}>Sign out</button>}
      {user && <button className="vg-textbtn vg-danger" style={{ alignSelf: "center", marginTop: 6 }} onClick={onDeleteAccount}>Delete my account</button>}
    </>
  );
}

function LoginScreen({ onSignedIn }) {
  const [legal, setLegal] = useState(false);
  return (
    <div className="vg-login">
      <div className="vg-login-top">
        <Logo size={56} idSuffix="login" />
        <h1 className="vg-h1">Welcome to Last Moment Study</h1>
        <p className="vg-lede">Sign in once and you stay signed in on this phone. Your downloads and saved notes follow you everywhere.</p>
      </div>
      <div className="vg-login-card"><AuthForm onSignedIn={onSignedIn} /></div>
      <p className="vg-note" style={{ textAlign: "center" }}>By continuing you agree to the <button className="vg-textbtn" style={{ display: "inline", padding: 0 }} onClick={() => setLegal(true)}>Privacy Policy and Terms</button>.</p>
      <LegalSheet open={legal} onClose={() => setLegal(false)} />
      <CreditFooter />
    </div>
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
function LastMomentStudy() {
  const [selectedUni, setSelectedUni] = useState(null);
  const [groupView, setGroupView] = useState(null);
  const [selectedSubject, setSelectedSubject] = useState(null);
  const [selectedYear, setSelectedYearRaw] = useState(1);
  const [selectedSemester, setSelectedSemester] = useState(1);
  const [section, setSection] = useState("study");
  const [branch, setBranchRaw] = useState(() => {
    try { return localStorage.getItem("lms_branch") || "cse"; } catch (e) { return "cse"; }
  });
  function setBranch(b) {
    setBranchRaw(b);
    setSelectedSubject(null);
    try { localStorage.setItem("lms_branch", b); } catch (e) { /* ignore */ }
  }
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [aiOpen, setAiOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [library, setLibrary] = useState([]);
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const [uploadedNotes, setUploadedNotes] = useState({});
  const [notesLoading, setNotesLoading] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(FIREBASE_ENABLED);
  const navInit = useRef(false);
  const [fileView, setFileView] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [reportItem, setReportItem] = useState(null);
  const [legalOpen, setLegalOpen] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine !== false);
  const [installEvt, setInstallEvt] = useState(null);
  const [uploadKind, setUploadKind] = useState("note");
  const [subjectSeg, setSubjectSeg] = useState(null);
  const [syllabusFor, setSyllabusFor] = useState(null);
  const blobCache = useRef(new Map());
  const viewToken = useRef(0);
  const [splashDone, setSplashDone] = useState(false);
  const [tgOpen, setTgOpen] = useState(false);
  const [streak, setStreak] = useState(0);
  const [lastView, setLastView] = useState(() => {
    try { return JSON.parse(localStorage.getItem("lms_last") || "null"); } catch (e) { return null; }
  });

  // Splash shows the logo and name for a moment on every app open (tap to skip).
  useEffect(() => {
    const t = setTimeout(() => setSplashDone(true), 2000);
    return () => clearTimeout(t);
  }, []);

  // Count app opens (used to time the Telegram invite).
  useEffect(() => {
    try { localStorage.setItem("lms_opens", String(Number(localStorage.getItem("lms_opens") || 0) + 1)); } catch (e) { /* ignore */ }
  }, []);

  // One-time invitation to the Telegram group (shown once per phone, from the second time the app is opened).
  useEffect(() => {
    if (!splashDone || (FIREBASE_ENABLED && !currentUser)) return undefined;
    let seen = false;
    let opens = 0;
    try { seen = !!localStorage.getItem("lms_tg"); opens = Number(localStorage.getItem("lms_opens") || 0); } catch (e) { /* ignore */ }
    if (seen || opens < 2) return undefined; // not on the very first open: let new students look around first
    const t = setTimeout(() => setTgOpen(true), 1500);
    return () => clearTimeout(t);
  }, [splashDone, currentUser && currentUser.uid]);

  function closeTg() {
    setTgOpen(false);
    try { localStorage.setItem("lms_tg", "1"); } catch (e) { /* ignore */ }
  }

  // Daily study streak: counts consecutive days the app was opened.
  useEffect(() => {
    try {
      const today = dayNum(new Date());
      const raw = JSON.parse(localStorage.getItem("lms_streak") || "null");
      let count = 1;
      if (raw && typeof raw.last === "number") {
        if (raw.last === today) count = raw.count;
        else if (today - raw.last === 1) count = raw.count + 1;
      }
      localStorage.setItem("lms_streak", JSON.stringify({ last: today, count }));
      setStreak(count);
    } catch (e) { /* storage unavailable */ }
  }, []);

  // Remember the last subject so Home can offer "Continue studying".
  useEffect(() => {
    if (!selectedUni || !selectedSubject) return;
    const v = { uniId: selectedUni.id, subject: selectedSubject, year: selectedYear, sem: selectedSemester };
    setLastView(v);
    try { localStorage.setItem("lms_last", JSON.stringify(v)); } catch (e) { /* ignore */ }
  }, [selectedUni, selectedSubject, selectedYear, selectedSemester]);

  function showToast(msg) {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  }
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Firebase auth state
  useEffect(() => {
    if (!FIREBASE_ENABLED) { setAuthLoading(false); return undefined; }
    let unsub = () => {};
    let dead = false;
    getFirebase()
      .then((fb) => {
        if (dead) return;
        unsub = fb.onAuthStateChanged(fb.auth, (user) => { setCurrentUser(user); setAuthLoading(false); });
      })
      .catch(() => setAuthLoading(false));
    return () => { dead = true; unsub(); };
  }, []);

  // Online/offline banner and the "install app" prompt.
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    const bip = (e) => { e.preventDefault(); setInstallEvt(e); };
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("beforeinstallprompt", bip);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("beforeinstallprompt", bip);
    };
  }, []);

  // Signed out: clear everything that belongs to the previous user.
  useEffect(() => {
    if (FIREBASE_ENABLED && !authLoading && !currentUser) {
      setSelectedUni(null); setSelectedSubject(null); setGroupView(null);
      setProfileOpen(false); setUploadedNotes({}); setLibrary([]);
      try { localStorage.removeItem("lms_chat"); } catch (e) { /* ignore */ }
      blobCache.current.clear();
      if (typeof caches !== "undefined") caches.delete("lms-notes-v1").catch(() => {});
    }
  }, [currentUser, authLoading]);

  // Downloads + Saved notes live in Firestore under users/{uid}/library.
  useEffect(() => {
    if (!FIREBASE_ENABLED || !currentUser) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const fb = await getFirebase();
        const snap = await fb.getDocs(fb.collection(fb.db, "users", currentUser.uid, "library"));
        if (cancelled) return;
        const items = [];
        snap.forEach((d) => {
          const x = d.data();
          items.push({ id: d.id, kind: x.kind, title: x.title, url: x.url, subject: x.subject, topic: x.topic, uniId: x.uniId, uniName: x.uniName, file: !!x.file, mime: x.mime || "", ts: (x.createdAt && x.createdAt.seconds) || 0 });
        });
        items.sort((a, b) => b.ts - a.ts);
        setLibrary(items.filter((i) => !isMessengerUrl(i.url)));
      } catch (e) {
        if (!cancelled) showToast("Couldn't load your saved notes.");
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser && currentUser.uid]);

  // Load this college's notes: everyone's public ones plus the signed-in user's own.
  // (No orderBy, so no composite index is needed. Sorted here instead.)
  useEffect(() => {
    if (!FIREBASE_ENABLED || !selectedUni) return undefined;
    let cancelled = false;
    setNotesLoading(true);
    (async () => {
      try {
        const fb = await getFirebase();
        const col = fb.collection(fb.db, "notes");
        const jobs = [fb.getDocs(fb.query(col, fb.where("uniId", "==", selectedUni.id), fb.where("visibility", "==", "public")))];
        if (currentUser) jobs.push(fb.getDocs(fb.query(col, fb.where("uniId", "==", selectedUni.id), fb.where("uploaderId", "==", currentUser.uid))));
        const snaps = await Promise.all(jobs);
        if (cancelled) return;
        const seen = new Set();
        const grouped = {};
        snaps.forEach((snap) => snap.forEach((d) => {
          if (seen.has(d.id)) return;
          seen.add(d.id);
          const x = d.data();
          const key = `${x.uniId}::${x.subject}`;
          (grouped[key] = grouped[key] || []).push({ id: d.id, uploaderId: x.uploaderId || "", path: x.path || "", name: x.name, url: x.url, topic: x.topic, visibility: x.visibility, mime: x.mime || "", type: x.type || "note", examYear: x.examYear || 0, session: x.session || "", ts: (x.createdAt && x.createdAt.seconds) || 0 });
        }));
        Object.keys(grouped).forEach((k) => grouped[k].sort((a, b) => b.ts - a.ts));
        setUploadedNotes((cur) => {
          const next = {};
          Object.keys(cur).forEach((k) => { if (!k.startsWith(`${selectedUni.id}::`)) next[k] = cur[k]; });
          return { ...next, ...grouped };
        });
      } catch (e) {
        if (!cancelled) showToast("Couldn't load saved notes. Check your Firebase rules.");
      } finally {
        if (!cancelled) setNotesLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUni && selectedUni.id, currentUser && currentUser.uid]);

  // Page title + favicon
  useEffect(() => {
    document.title = "Last Moment Study — RGPV, AKTU & B.Tech Exam Prep";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><linearGradient id="g" x1="0" y1="0" x2="40" y2="40"><stop stop-color="#F5A623"/><stop offset="1" stop-color="#4FD1C5"/></linearGradient></defs><rect width="40" height="40" rx="9" fill="#0B1220"/><circle cx="20" cy="20" r="15" stroke="url(#g)" stroke-width="3"/><path d="M22 7 L12.5 22.5 H19 L17 33 L29 16.5 H21.5 L22 7 Z" fill="url(#g)"/></svg>`;
    let link = document.querySelector("link[rel='icon']");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }, []);

  // Browser/Android back button support: every screen change is a history entry.
  useEffect(() => {
    try {
      const st = { uni: selectedUni ? selectedUni.id : null, sub: selectedSubject, grp: groupView, prof: profileOpen };
      const cur = window.history.state;
      if (!navInit.current) {
        navInit.current = true;
        window.history.replaceState({ ...st, depth: 0 }, "");
        return;
      }
      if (cur && cur.uni === st.uni && cur.sub === st.sub && cur.grp === st.grp && cur.prof === st.prof) return;
      window.history.pushState({ ...st, depth: ((cur && cur.depth) || 0) + 1 }, "");
    } catch (e) { /* history unavailable (sandboxed preview) */ }
  }, [selectedUni, selectedSubject, groupView, profileOpen]);

  useEffect(() => {
    function onPop(e) {
      const s = e.state;
      if (!s || typeof s !== "object" || !("uni" in s)) return;
      setSelectedUni(s.uni ? ALL_COLLEGES.find((c) => c.id === s.uni) || null : null);
      setSelectedSubject(s.sub || null);
      setGroupView(s.grp || null);
      setProfileOpen(!!s.prof);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Every screen change starts at the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [selectedUni && selectedUni.id, selectedSubject, groupView, profileOpen]);

  useEffect(() => { if (!selectedSubject) setSubjectSeg(null); }, [selectedSubject]);
  useEffect(() => { setSyllabusFor(null); }, [selectedUni && selectedUni.id, selectedSubject]);

  function setSelectedYear(y) {
    setSelectedYearRaw(y);
    setSelectedSemester(YEARS_DATA.find((yd) => yd.year === y).semesters[0].sem);
  }

  function openCollege(uni) {
    setSelectedUni(uni);
    setSection("study");
    setSelectedSubject(null);
    setSelectedYearRaw(1);
    setSelectedSemester(1);
  }

  function handleTileOpen(uni) {
    if (uni.isGroup) setGroupView(uni.id);
    else openCollege(uni);
  }

  function goBack() {
    let depth = 0;
    try { depth = (window.history.state && window.history.state.depth) || 0; } catch (e) { /* ignore */ }
    if (depth > 0) { window.history.back(); return; }
    if (profileOpen) setProfileOpen(false);
    else if (selectedSubject) setSelectedSubject(null);
    else if (selectedUni) {
      setGroupView(IIT_IDS.includes(selectedUni.id) ? "iit-group" : null);
      setSelectedUni(null);
    } else setGroupView(null);
  }

  function continueLast() {
    const uni = lastView && ALL_COLLEGES.find((c) => c.id === lastView.uniId);
    if (!uni) return;
    setProfileOpen(false);
    setGroupView(null);
    setSelectedUni(uni);
    setSection("study");
    setSelectedYearRaw(lastView.year);
    setSelectedSemester(lastView.sem);
    setSelectedSubject(lastView.subject);
  }

  function goHome() {
    setProfileOpen(false);
    setSelectedUni(null);
    setSelectedSubject(null);
    setGroupView(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleUpload({ uniId, year, sem, subject, topic, visibility, file, kind, examYear, session }, onProgress) {
    const uni = ALL_COLLEGES.find((u) => u.id === uniId);
    if (!uni) throw new Error("Please choose a valid university.");
    const mime = mimeFromName(file.name); // always one of the allowed types (browsers sometimes report odd ones for zip/csv)
    let url;
    let docId = "local-" + Date.now();
    let path = "";
    if (FIREBASE_ENABLED) {
      if (!currentUser) throw new Error("Please sign in to upload.");
      try {
        const fb = await getFirebase();
        const safe = (s) => s.replace(/[^a-zA-Z0-9._-]+/g, "_");
        path = `notes/${currentUser.uid}/${uniId}/${safe(subject)}/${Date.now()}_${safe(file.name)}`;
        const ref = fb.storageRef(fb.storage, path);
        const task = fb.uploadBytesResumable(ref, file, { contentType: mime });
        await new Promise((resolve, reject) => {
          task.on("state_changed", (snap) => onProgress && onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)), reject, resolve);
        });
        url = await fb.getDownloadURL(ref);
        const docRef = await fb.addDoc(fb.collection(fb.db, "notes"), {
          uniId, year, sem, subject, topic, visibility, type: kind, examYear: kind === "pyq" ? examYear : 0, session: kind === "pyq" ? session : "",
          uploaderId: currentUser.uid, name: file.name, mime, size: file.size, url, path,
          createdAt: fb.serverTimestamp(),
        });
        docId = docRef.id;
      } catch (e) {
        const denied = e && (e.code === "storage/unauthorized" || e.code === "permission-denied");
        throw new Error(denied ? "Upload was blocked by your Firebase rules. Check the Storage and Firestore rules." : "Upload failed. Check your connection and try again.");
      }
    } else {
      url = URL.createObjectURL(file);
    }
    const key = `${uniId}::${subject}`;
    setUploadedNotes((cur) => ({ ...cur, [key]: [{ id: docId, local: !FIREBASE_ENABLED, uploaderId: currentUser ? currentUser.uid : "", path, name: file.name, url, topic, visibility, mime, type: kind, examYear: kind === "pyq" ? examYear : 0, session: kind === "pyq" ? session : "", ts: Date.now() / 1000 }, ...(cur[key] || [])] }));
    setGroupView(null);
    setProfileOpen(false);
    setSelectedUni(uni);
    setSection(kind === "syllabus" ? "syllabus" : "study");
    setSelectedYearRaw(year);
    setSelectedSemester(sem);
    setSelectedSubject(kind === "syllabus" ? null : subject);
    setUploadOpen(false);
    setSubjectSeg(kind === "pyq" ? "pyqs" : null);
    showToast(kind === "pyq" ? `Added ${examYear} paper to ${subject}` : kind === "syllabus" ? `Syllabus added to ${subject}` : `Added to ${subject}: ${topic}`);
  }

  async function persistItem(kind, item) {
    const id = itemId(kind, item.url);
    const rec = { id, kind, title: item.title, url: item.url, subject: item.subject || "", topic: item.topic || "", uniId: item.uniId || "", uniName: item.uniName || "", file: !!item.file, mime: item.mime || "", ts: Date.now() / 1000 };
    setLibrary((cur) => [rec, ...cur.filter((i) => i.id !== id)]);
    if (FIREBASE_ENABLED && currentUser) {
      try {
        const fb = await getFirebase();
        await fb.setDoc(fb.doc(fb.db, "users", currentUser.uid, "library", id), {
          kind, title: rec.title, url: rec.url, subject: rec.subject, topic: rec.topic, uniId: rec.uniId, uniName: rec.uniName, file: rec.file, mime: rec.mime,
          createdAt: fb.serverTimestamp(),
        });
      } catch (e) {
        showToast("Couldn't sync to your account. Check your Firebase rules.");
      }
    }
  }

  async function getToken() {
    return currentUser && currentUser.getIdToken ? currentUser.getIdToken() : null;
  }

  function openUpload(kind) {
    setUploadKind(kind || "note");
    setUploadOpen(true);
  }

  function openNote(item) { persistItem("download", item); }

  function closeFile() {
    viewToken.current += 1;
    setFileView(null);
  }

  // Download the note first (with progress), keep a copy on the phone, then open it.
  async function openFile(item) {
    const token = ++viewToken.current;
    persistItem("download", item);
    const hit = blobCache.current.get(item.url);
    if (hit) {
      setFileView({ phase: "ready", item, blobUrl: hit.blobUrl, mime: hit.mime });
      return;
    }
    setFileView({ phase: "downloading", item, progress: 0 });
    try {
      let blob = await readCachedFile(item.url);
      if (!blob) {
        const res = await fetch(item.url);
        if (!res.ok) throw new Error("http " + res.status);
        const total = Number(res.headers.get("content-length")) || 0;
        if (res.body && res.body.getReader && total) {
          const reader = res.body.getReader();
          const chunks = [];
          let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got += value.length;
            if (token !== viewToken.current) { reader.cancel(); return; }
            const pct = Math.min(99, Math.round((got / total) * 100));
            setFileView((v) => (v && v.phase === "downloading" ? { ...v, progress: pct } : v));
          }
          blob = new Blob(chunks);
        } else {
          blob = await res.blob();
        }
        if (token !== viewToken.current) return;
        const m0 = blob.type && blob.type !== "application/octet-stream" ? blob.type : item.mime || mimeFromName(item.title);
        writeCachedFile(item.url, blob, m0);
      }
      if (token !== viewToken.current) return;
      const mime = blob.type && blob.type !== "application/octet-stream" ? blob.type : item.mime || mimeFromName(item.title);
      const typed = blob.type === mime ? blob : new Blob([blob], { type: mime });
      const blobUrl = URL.createObjectURL(typed);
      blobCache.current.set(item.url, { blobUrl, mime });
      setFileView({ phase: "ready", item, blobUrl, mime });
    } catch (e) {
      if (token === viewToken.current) setFileView({ phase: "error", item });
    }
  }

  async function toggleSave(item) {
    const id = itemId("saved", item.url);
    if (library.some((i) => i.id === id)) {
      setLibrary((cur) => cur.filter((i) => i.id !== id));
      showToast("Removed from saved.");
      if (FIREBASE_ENABLED && currentUser) {
        try {
          const fb = await getFirebase();
          await fb.deleteDoc(fb.doc(fb.db, "users", currentUser.uid, "library", id));
        } catch (e) { showToast("Couldn't sync to your account."); }
      }
    } else {
      showToast("Saved to your profile.");
      await persistItem("saved", item);
    }
  }

  async function deleteNote(n) {
    try {
      if (FIREBASE_ENABLED && n.id && !n.local) {
        const fb = await getFirebase();
        await fb.deleteDoc(fb.doc(fb.db, "notes", n.id));
        if (n.path) {
          try { await fb.deleteObject(fb.storageRef(fb.storage, n.path)); } catch (e) { /* the file may already be gone */ }
        }
      }
      setUploadedNotes((cur) => {
        const next = {};
        Object.keys(cur).forEach((k) => { next[k] = cur[k].filter((x) => x !== n && !(n.id && x.id === n.id)); });
        return next;
      });
      showToast("Deleted.");
    } catch (e) {
      showToast("Couldn't delete. Please try again.");
    }
  }

  async function submitReport(n, reason) {
    setReportItem(null);
    try {
      if (FIREBASE_ENABLED && currentUser && n.id) {
        const fb = await getFirebase();
        await fb.addDoc(fb.collection(fb.db, "reports"), { noteId: n.id, url: n.url, reason, reporterId: currentUser.uid, createdAt: fb.serverTimestamp() });
      }
      showToast("Thanks. We'll review this upload.");
    } catch (e) {
      showToast("Couldn't send the report. Please try again.");
    }
  }

  async function deleteAccount() {
    if (!FIREBASE_ENABLED || !currentUser) return;
    try {
      const fb = await getFirebase();
      const uid = currentUser.uid;
      const mine = await fb.getDocs(fb.query(fb.collection(fb.db, "notes"), fb.where("uploaderId", "==", uid)));
      const jobs = [];
      mine.forEach((d) => {
        const x = d.data();
        jobs.push((async () => {
          if (x.path) { try { await fb.deleteObject(fb.storageRef(fb.storage, x.path)); } catch (e) { /* ignore */ } }
          await fb.deleteDoc(fb.doc(fb.db, "notes", d.id));
        })());
      });
      const lib = await fb.getDocs(fb.collection(fb.db, "users", uid, "library"));
      lib.forEach((d) => jobs.push(fb.deleteDoc(fb.doc(fb.db, "users", uid, "library", d.id))));
      await Promise.all(jobs);
      await fb.deleteUser(fb.auth.currentUser);
      showToast("Your account was deleted.");
    } catch (e) {
      if (e && e.code === "auth/requires-recent-login") showToast("For security, sign out, sign in again, then delete your account.");
      else showToast("Couldn't delete the account. Please try again.");
    }
  }

  async function installApp() {
    if (!installEvt) return;
    installEvt.prompt();
    try { await installEvt.userChoice; } catch (e) { /* ignore */ }
    setInstallEvt(null);
  }

  async function signOutUser() {
    try {
      const fb = await getFirebase();
      await fb.signOut(fb.auth);
      showToast("Signed out.");
    } catch (e) {
      showToast("Couldn't sign out. Please try again.");
    }
  }

  const displayList = [IIT_TILE, ...UNIVERSITIES.filter((u) => !IIT_IDS.includes(u.id))];
  const typeItems = ["All", ...Array.from(new Set(displayList.map((u) => u.type)))].map((t) => ({ id: t, label: t, color: t === "All" ? undefined : TYPE_COLOR[t] }));
  const q = search.trim().toLowerCase();
  const filtered = displayList.filter((u) => {
    const okSearch = !q || u.name.toLowerCase().includes(q) || u.full.toLowerCase().includes(q) || u.city.toLowerCase().includes(q);
    return okSearch && (typeFilter === "All" || u.type === typeFilter);
  });

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const firstName = currentUser ? ((currentUser.displayName || "").split(" ")[0] || (currentUser.email || "").split("@")[0] || "") : "";
  const lastUni = lastView ? ALL_COLLEGES.find((c) => c.id === lastView.uniId) : null;
  const onHome = !selectedUni && !groupView && !profileOpen;
  const barTitle = profileOpen ? "Profile" : selectedSubject || (selectedUni ? selectedUni.name : "IIT campuses");
  const uploadDefaults = { ...(selectedUni ? { uniId: selectedUni.id, branch, year: selectedYear, sem: selectedSemester, subject: selectedSubject || (syllabusFor ? syllabusFor.subject : undefined) } : {}), kind: uploadKind };

  if (!splashDone || (FIREBASE_ENABLED && authLoading)) {
    return <SplashScreen onSkip={FIREBASE_ENABLED && authLoading ? undefined : () => setSplashDone(true)} />;
  }

  // Login wall: the app needs a signed-in user (only when Firebase is configured).
  if (FIREBASE_ENABLED && !currentUser) {
    return (
      <div className="vg-root">
        <style>{CSS}</style>
        <div className="vg-bg" aria-hidden="true" />
        {authLoading ? (
          <div className="vg-splash" aria-label="Loading"><Logo size={64} idSuffix="splash" /></div>
        ) : (
          <LoginScreen onSignedIn={() => showToast("Signed in.")} />
        )}
        {toast && <div className="vg-toast" role="status">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="vg-root">
      <style>{CSS}</style>
      <div className="vg-bg" aria-hidden="true" />

      <div className="vg-app">
        <header className="vg-bar">
          {onHome ? (
            <div className="vg-brand"><Logo size={28} idSuffix="bar" /> Last Moment Study</div>
          ) : (
            <>
              <button className="vg-icon-btn" onClick={goBack} aria-label="Go back"><Icon name="back" size={20} /></button>
              <div className="vg-bar-title">{barTitle}</div>
            </>
          )}
        </header>

        {!online && <div className="vg-offline" role="status">You are offline. Notes you already opened still work.</div>}
        <main className="vg-main">
          {onHome && (
            <>
              <section className="vg-hero2">
                <span className="vg-doodle" style={{ top: 10, right: 16, fontSize: 64, transform: "rotate(12deg)" }} aria-hidden="true">∑</span>
                <span className="vg-doodle" style={{ bottom: 6, right: 70, fontSize: 40, transform: "rotate(-10deg)" }} aria-hidden="true">π</span>
                <span className="vg-doodle" style={{ bottom: 14, right: 14, fontSize: 36, transform: "rotate(8deg)" }} aria-hidden="true">√x</span>
                <div className="vg-greet">{greeting}{firstName ? `, ${firstName}` : ""}</div>
                <h1 className="vg-h1">Your college. Your papers. All mapped out.</h1>
                <p className="vg-lede">Pick your college, then your year and semester. Every note, previous year paper and test series link is free.</p>
                {streak > 0 && <div className="vg-streak">🔥 {streak}-day study streak</div>}
              </section>
              <div className="vg-quick">
                <button className="vg-qtile" style={{ "--accent": "var(--violet)" }} onClick={() => setAiOpen(true)}><span className="vg-qico"><Icon name="spark" size={22} /></span>Ask AI</button>
                <button className="vg-qtile" style={{ "--accent": "var(--amber)" }} onClick={() => openUpload()}><span className="vg-qico"><Icon name="upload" size={22} /></span>Upload</button>
                <button className="vg-qtile" style={{ "--accent": "var(--rose)" }} onClick={() => setProfileOpen(true)}><span className="vg-qico"><Icon name="bookmark" size={22} /></span>Saved</button>
              </div>
              {lastUni && lastView && (
                <button className="vg-continue" onClick={continueLast}>
                  <span className="vg-continue-ico"><Icon name="play" size={18} fill /></span>
                  <span>
                    <div className="vg-continue-k">Continue studying</div>
                    <div className="vg-continue-t">{lastView.subject}</div>
                    <div className="vg-continue-m">{lastUni.name}</div>
                  </span>
                </button>
              )}
              <a className="vg-tg" href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer">
                <span className="vg-tg-ico"><Icon name="telegram" size={24} /></span>
                <span className="vg-tg-main">
                  <div className="vg-tg-t">Join our Telegram</div>
                  <div className="vg-tg-m">Free notes, PYQ updates and doubt solving</div>
                </span>
                <span className="vg-tg-join">Join</span>
              </a>
              <div className="vg-search">
                <Icon name="search" size={20} />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search college or city" aria-label="Search colleges" />
                {search && <button className="vg-clear" onClick={() => setSearch("")} aria-label="Clear search"><Icon name="close" size={16} /></button>}
              </div>
              <ChipRow items={typeItems} active={typeFilter} onSelect={setTypeFilter} />
              {filtered.length > 0 ? (
                <div className="vg-list">
                  {filtered.map((u) => <CollegeRow key={u.id} uni={u} onOpen={handleTileOpen} />)}
                </div>
              ) : (
                <div className="vg-empty"><b>No college found</b>Try another name or city, or clear the filter.</div>
              )}
            </>
          )}

          {profileOpen && <ProfileView
            user={currentUser} library={library} onSignOut={signOutUser} onToggleSave={toggleSave} onOpenFile={openFile}
            installEvt={installEvt} onInstall={installApp} onLegal={() => setLegalOpen(true)}
            onDeleteAccount={() => setConfirm({ title: "Delete your account?", text: "This permanently deletes your account, your uploads, and your Downloads and Saved notes. It cannot be undone.", yes: "Delete my account", onYes: deleteAccount })}
          />}

          {!profileOpen && !selectedUni && groupView === "iit-group" && (
            <>
              <div className="vg-label" style={{ marginTop: 0 }}>Choose your IIT campus</div>
              <div className="vg-list">
                {IIT_GROUP.map((u) => <CollegeRow key={u.id} uni={u} onOpen={openCollege} />)}
              </div>
            </>
          )}

          {!profileOpen && selectedUni && selectedSubject && (
            <SubjectScreen
              uni={selectedUni}
              year={selectedYear}
              sem={selectedSemester}
              subject={selectedSubject}
              uploadedNotes={uploadedNotes}
              loading={notesLoading}
              onUpload={() => openUpload()}
              onUploadPyq={() => openUpload("pyq")}
              initialSeg={subjectSeg}
              library={library}
              onOpenNote={openNote}
              onToggleSave={toggleSave}
              onOpenFile={openFile}
              currentUserId={currentUser ? currentUser.uid : ""}
              onDeleteNote={(n) => setConfirm({ title: "Delete this upload?", text: "It will be removed for everyone and cannot be undone.", yes: "Delete", onYes: () => deleteNote(n) })}
              onReportNote={(n) => setReportItem(n)}
            />
          )}

          {!profileOpen && selectedUni && !selectedSubject && (
            <>
              <div className="vg-headcard" style={{ "--accent": TYPE_COLOR[selectedUni.type] }}>
                <span className="vg-avatar">{initialsOf(selectedUni)}</span>
                <div>
                  <div className="vg-head-name">{selectedUni.name}</div>
                  <div className="vg-head-meta">{selectedUni.city} · Est. {selectedUni.estd}</div>
                </div>
              </div>
              <Segmented items={TABS} active={section} onChange={setSection} />
              {section === "study" && (
                <StudyView
                  uni={selectedUni} year={selectedYear} sem={selectedSemester}
                  setYear={setSelectedYear} setSem={setSelectedSemester}
                  branch={branch} setBranch={setBranch}
                  onPickSubject={(sub) => { setSubjectSeg(null); setSelectedSubject(sub); }} onUpload={() => openUpload()}
                  uploadedNotes={uploadedNotes}
                />
              )}
              {section === "syllabus" && (
                <SyllabusView uni={selectedUni} year={selectedYear} sem={selectedSemester} setYear={setSelectedYear} setSem={setSelectedSemester} branch={branch} setBranch={setBranch}
                  onPick={(name, meta) => setSyllabusFor({ subject: name, meta })}
                  countFor={(name) => (uploadedNotes[`${selectedUni.id}::${name}`] || []).filter((n) => n.type === "syllabus").length} />
              )}
              {section === "about" && <AboutView uni={selectedUni} />}
            </>
          )}
        </main>

        <CreditFooter />

        <nav className="vg-tabbar" aria-label="Main">
          <button className={cx("vg-tab", onHome && "vg-tab-on")} onClick={goHome}>
            <span className="vg-tab-ico"><Icon name="home" size={22} /></span><span>Home</span>
          </button>
          <button className="vg-tab" onClick={() => openUpload()}>
            <span className="vg-tab-pill"><Icon name="upload" size={20} /></span>
            <span>Upload</span>
          </button>
          <button className={cx("vg-tab", aiOpen && "vg-tab-on")} onClick={() => setAiOpen(true)}>
            <span className="vg-tab-ico"><Icon name="spark" size={22} /></span><span>Ask AI</span>
          </button>
          <button className={cx("vg-tab", profileOpen && "vg-tab-on")} onClick={() => setProfileOpen(true)}>
            <span className="vg-tab-ico"><Icon name="user" size={22} /></span><span>Profile</span>
          </button>
        </nav>
      </div>

      {toast && <div className="vg-toast" role="status">{toast}</div>}

      <Sheet open={tgOpen} onClose={closeTg} title="Join our Telegram" subtitle="Community">
        <div className="vg-sheet-body">
          <p className="vg-note" style={{ fontSize: 14.5 }}>Get new notes, previous year papers and exam updates first, and ask your doubts to other students.</p>
          <a className="vg-btn vg-btn-tg" href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer" onClick={closeTg}><Icon name="telegram" size={20} /> Join on Telegram</a>
          <button className="vg-btn vg-btn-ghost" onClick={closeTg}>Maybe later</button>
        </div>
      </Sheet>
      {selectedUni && (
        <SyllabusSheet
          open={!!syllabusFor} onClose={() => setSyllabusFor(null)} uni={selectedUni}
          subject={syllabusFor ? syllabusFor.subject : ""} meta={syllabusFor ? syllabusFor.meta : null}
          semLabel={getSemester(selectedYear, selectedSemester).label}
          files={syllabusFor ? (uploadedNotes[`${selectedUni.id}::${syllabusFor.subject}`] || []).filter((n) => n.type === "syllabus") : []}
          onOpenFile={openFile}
          onOpenSubject={(sub) => { setSyllabusFor(null); setSubjectSeg(null); setSelectedSubject(sub); }}
          onUpload={() => openUpload("syllabus")}
        />
      )}
      <FileViewer view={fileView} onClose={closeFile} />
      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
      <ReportSheet item={reportItem} onPick={submitReport} onClose={() => setReportItem(null)} />
      <LegalSheet open={legalOpen} onClose={() => setLegalOpen(false)} />
      <AssistantSheet key={currentUser ? currentUser.uid : "anon"} open={aiOpen} onClose={() => setAiOpen(false)} uni={selectedUni} branch={branch} year={selectedYear} sem={selectedSemester} subject={selectedSubject} getToken={getToken} />
      <UploadSheet open={uploadOpen} onClose={() => setUploadOpen(false)} onUpload={handleUpload} defaults={uploadDefaults} />
    </div>
  );
}

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err) { console.error(err); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="vg-root">
        <style>{CSS}</style>
        <div className="vg-bg" aria-hidden="true" />
        <div className="vg-login">
          <Logo size={56} idSuffix="err" />
          <h1 className="vg-h1">Something went wrong</h1>
          <p className="vg-lede">Please reload the app. Your saved notes and account are safe.</p>
          <button className="vg-btn" onClick={() => window.location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <LastMomentStudy />
    </ErrorBoundary>
  );
}

/* =============================================================================
   This single file is the APP only (demo mode). The ready-to-deploy project (hosting files,
   rules, PWA, tests, bulk-upload tool) is in last-moment-study.zip: use that to deploy.
   Below is the code of the AI backend (the zip has it as functions/index.js).
============================================================================= */

/* ---------------------------- functions/package.json ---------------------------

{
  "name": "last-moment-study-functions",
  "private": true,
  "engines": { "node": "20" },
  "main": "index.js",
  "dependencies": {
    "firebase-admin": "^12.0.0",
    "firebase-functions": "^6.0.0"
  }
}

--------------------------------------------------------------------------------- */

/* ------------------------------ functions/index.js ------------------------------

// Study assistant backend for Last Moment Study (Firebase Cloud Function, 2nd gen).
// The AI key lives ONLY here (as a Firebase secret), never in the app code.
//
// Setup (once):
//   1. Get an API key at https://console.anthropic.com and add credit (usage is billed per message).
//   2. Upgrade the Firebase project to the Blaze plan (Cloud Functions need it).
//   3. firebase functions:secrets:set ANTHROPIC_API_KEY      (paste the key)
//   4. firebase deploy --only functions
//   5. Put the printed studyChat URL in .env as VITE_AI_ENDPOINT, then rebuild and redeploy hosting.
//
// Safety built in: only signed-in students can call it (Firebase ID token), each
// student gets HOURLY_LIMIT questions per hour, and history/photo sizes are capped.

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp();
const ANTHROPIC_API_KEY = defineSecret("ANTHROPIC_API_KEY");

// Model ids checked against Anthropic's docs (Dec 2026): claude-sonnet-5-5, claude-haiku-5-5.
const MODEL = "claude-sonnet-5-5"; // use "claude-haiku-5-5" for a cheaper, faster assistant
const HOURLY_LIMIT = 40;
const MAX_HISTORY = 20;
const MAX_CHARS = 6000;
const MAX_IMAGE_CHARS = 2_000_000; // about 1.5 MB of base64
// Thinking tokens also count toward max_tokens, so keep this generous.
const MAX_OUTPUT_TOKENS = 4096;
const UPSTREAM_TIMEOUT_MS = 100 * 1000;

// Sonnet 5.5 / Haiku 5.5 think by default before answering, which delays the first word.
// For a chat the quick answer matters more, so up-front thinking is switched off. Per the docs
// Sonnet 5.5 needs {"type":"between_tools"} (it rejects "disabled"); Haiku 5.5 uses "disabled".
function thinkingFor(model) {
  if (/sonnet-5-5/.test(model)) return { type: "between_tools" };
  if (/haiku-5-5|opus-5$|sonnet-5$/.test(model)) return { type: "disabled" };
  return undefined;
}

const SYSTEM = `You are "Study Buddy", the AI tutor inside the Last Moment Study app, used by Indian B.Tech students (mainly RGPV Bhopal, also AKTU, IITs and other colleges).
Help with anything related to studies: explaining concepts, solving numericals and problems step by step, writing and debugging code, short revision notes, important questions, quizzes, exam strategy, project ideas, GATE, placements, resumes and study planning.
Rules:
- Reply in the language the student writes in (English, Hindi or Hinglish).
- Be accurate. Explain simply first, then add depth. Use small examples. For numericals show every step and the final answer, and double-check the arithmetic.
- For exam answers follow the university style when asked: definition, diagram described in words, key points, example. Mention how marks are usually split (2, 7 or 10 marks) but never invent exact paper years or questions.
- Keep formatting clean: short paragraphs, bullet points and numbered steps. Put code in fenced code blocks with the language name. Do not use LaTeX; write maths in plain text or Unicode (x², √, ∑, ≤).
- Keep answers focused. If a topic is big, give the key points first and offer to go deeper.
- If you are not sure, say so instead of guessing. Never invent links, syllabus details or paper contents.
- Stay on studies and student life (exams, career, study motivation). If asked something unrelated, politely say you only help with studies and offer a study-related alternative.
- You cannot open links or files. If a photo of a question is attached, read it carefully and answer it.
- When useful, mention that notes, previous year papers (PYQs) and test series are inside the app under college > subject, and that students can upload notes there.`;

function clean(v, n) { return String(v == null ? "" : v).replace(/[\r\n]+/g, " ").slice(0, n); }

async function allowed(uid) {
  const ref = admin.firestore().doc(`aiUsage/${uid}`);
  const now = Date.now();
  return admin.firestore().runTransaction(async (t) => {
    const d = (await t.get(ref)).data() || {};
    let start = d.start || now;
    let count = d.count || 0;
    if (now - start > 3600 * 1000) { start = now; count = 0; }
    if (count >= HOURLY_LIMIT) return false;
    t.set(ref, { start, count: count + 1 });
    return true;
  });
}

// Anthropic needs non-empty messages that alternate user/assistant, starting with the user.
function normalise(list) {
  const out = [];
  for (const m of list) {
    if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") continue;
    const content = m.content.slice(0, MAX_CHARS).trim();
    if (!content) continue;
    const image = typeof m.image === "string" ? m.image : "";
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role) {
      prev.content += "\n\n" + content;
      if (image) prev.image = image;
    } else {
      out.push({ role: m.role, content, image });
    }
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

async function callAnthropic(payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY.value(),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(payload),
    });
  } finally {
    clearTimeout(timer);
  }
}

exports.studyChat = onRequest(
  { region: "asia-south1", secrets: [ANTHROPIC_API_KEY], cors: true, timeoutSeconds: 120, memory: "256MiB", maxInstances: 10 },
  async (req, res) => {
    if (req.method !== "POST") { res.status(405).json({ error: "Use POST." }); return; }

    // 1. Only signed-in students.
    let uid;
    try {
      const h = req.headers.authorization || "";
      if (!h.startsWith("Bearer ")) throw new Error("no token");
      uid = (await admin.auth().verifyIdToken(h.slice(7))).uid;
    } catch (e) {
      res.status(401).json({ error: "Please sign in again to use the study assistant." });
      return;
    }

    // 2. Rate limit per student.
    try {
      if (!(await allowed(uid))) {
        res.status(429).json({ error: "You've asked a lot in the last hour. Please try again in a little while." });
        return;
      }
    } catch (e) {
      console.error("rate limit error", e);
      res.status(500).json({ error: "The study assistant is busy. Please try again." });
      return;
    }

    // 3. Build the conversation.
    const body = req.body || {};
    const msgs = normalise(Array.isArray(body.messages) ? body.messages.slice(-MAX_HISTORY) : []);
    if (!msgs.length || msgs[msgs.length - 1].role !== "user") { res.status(400).json({ error: "Ask a question first." }); return; }

    const last = msgs.length - 1;
    const apiMessages = msgs.map((m, i) => {
      const okImage = i === last && m.image.startsWith("data:image/jpeg;base64,") && m.image.length < MAX_IMAGE_CHARS;
      if (!okImage) return { role: m.role, content: m.content };
      return {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: m.image.slice("data:image/jpeg;base64,".length) } },
          { type: "text", text: m.content },
        ],
      };
    });

    const c = body.context || {};
    const ctx = [
      c.college && `College: ${clean(c.college, 80)}`,
      c.branch && `Branch: ${clean(c.branch, 20)}`,
      c.year && `Year: ${clean(c.year, 4)}`,
      c.semester && `Semester: ${clean(c.semester, 4)}`,
      c.subject && `Subject the student has open: ${clean(c.subject, 80)}`,
    ].filter(Boolean).join(". ");

    const payload = {
      model: MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      stream: true,
      system: ctx ? `${SYSTEM}\n\nStudent context: ${ctx}.` : SYSTEM,
      messages: apiMessages,
    };
    const thinking = thinkingFor(MODEL);
    if (thinking) payload.thinking = thinking;

    // 4. Call the model, then stream the answer back as plain text.
    try {
      let upstream = await callAnthropic(payload);
      if (upstream.status === 400 && payload.thinking) {
        // If the API ever rejects the thinking setting, retry once without it.
        console.error("Anthropic 400 with thinking, retrying without:", await upstream.text());
        delete payload.thinking;
        upstream = await callAnthropic(payload);
      }
      if (!upstream.ok || !upstream.body) {
        const detail = await upstream.text();
        console.error("Anthropic error", upstream.status, detail);
        if (upstream.status === 429 || upstream.status === 529 || upstream.status >= 500) {
          res.status(503).json({ error: "The study assistant is very busy right now. Please try again in a minute." });
        } else {
          // 401/402/403 here mean a bad key, no credit or a wrong model: the owner must fix it.
          res.status(502).json({ error: "The study assistant is not available right now. Please try again later." });
        }
        return;
      }
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Accel-Buffering", "no");

      const dec = new TextDecoder();
      let buf = "";
      let wrote = false;
      let stopReason = "";
      let failed = false;
      const handle = (line) => {
        if (!line.startsWith("data:")) return;
        let ev;
        try { ev = JSON.parse(line.slice(5).trim()); } catch (e) { return; } // keep-alive or partial line
        if (ev.type === "content_block_delta" && ev.delta && ev.delta.type === "text_delta") { res.write(ev.delta.text); wrote = true; }
        else if (ev.type === "message_delta" && ev.delta && ev.delta.stop_reason) stopReason = ev.delta.stop_reason;
        else if (ev.type === "error") { failed = true; console.error("Anthropic stream error", JSON.stringify(ev.error)); }
      };
      for await (const chunk of upstream.body) {
        buf += dec.decode(chunk, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          handle(line);
        }
      }
      if (buf.trim()) handle(buf.trim());
      if (failed && !wrote) res.write("The study assistant is busy right now. Please try again.");
      else if (failed) res.write("\n\n(The answer stopped early. Send \"continue\" to get the rest.)");
      else if (stopReason === "max_tokens") res.write("\n\n(This answer was cut short. Send \"continue\" to get the rest.)");
      else if (!wrote) res.write("I couldn't come up with an answer. Please try asking again.");
      res.end();
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.status(500).json({ error: "The study assistant is busy. Please try again." });
      else res.end();
    }
  }
);

--------------------------------------------------------------------------------- */
