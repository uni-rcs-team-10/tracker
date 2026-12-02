/* Firebase WEB config for the real-time /test page. These values are public by design (they only identify
   the project; access is controlled by firestore.rules). NOT the service-account key, which must never go here.
   Get it: Firebase Console -> Project settings -> General -> Your apps -> Add app (Web) -> copy firebaseConfig.
   While apiKey is empty (or Firestore denies reads) the page uses the periodic snapshot instead of the live connection. */
window.FIREBASE_WEB_CONFIG = {
  apiKey: 'AIzaSyC1zIvsVLSuh7-Si6y67nmuosFG0WkBkqg',
  authDomain: 'lm-psychometrics-storage.firebaseapp.com',
  projectId: 'lm-psychometrics-storage',
  appId: '1:649693347919:web:908b0a568d71d726fe2a3a'
};

/* Collections offered in the page's collection picker. The browser cannot list Firestore collections, so the
   picker uses the ones found in the build-time snapshot (data/firebase_runs.json) plus any listed here.
   Add a new collection here to watch it live before the next snapshot (every 15 min) picks it up.
   Each collection must have the same shape as persona_runs: {collection}/{run}/prompts/{prompt}. */
window.FIREBASE_COLLECTIONS = ['persona_runs'];
