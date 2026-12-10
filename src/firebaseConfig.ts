export interface AppFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
}

const firebaseConfig: AppFirebaseConfig = {
  apiKey: "AIzaSyDhmGecJNSeOwJR6niCUA1Wai9E3WlxIJ4",
  authDomain: "radaradv-95dbf.firebaseapp.com",
  projectId: "radaradv-95dbf",
  storageBucket: "radaradv-95dbf.firebasestorage.app",
  messagingSenderId: "976039849922",
  appId: "1:976039849922:web:19ad4cd56b7f4788bdf05b",
};

export default firebaseConfig;
