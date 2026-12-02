/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/12.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/12.0.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyDsgI2YKY7X0y59nQIFIqmoj4nUwICMz2I',
  authDomain: 'project-acb6a1bd-69d9-41c0-bd2.firebaseapp.com',
  projectId: 'project-acb6a1bd-69d9-41c0-bd2',
  storageBucket: 'project-acb6a1bd-69d9-41c0-bd2.firebasestorage.app',
  messagingSenderId: '592170230087',
  appId: '1:592170230087:web:87fe139d273819b5f5ac62',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload?.notification?.title || 'Cauvery Delta Mobility';
  const body = payload?.notification?.body || 'You have a new two-wheeler ride or safety update.';
  self.registration.showNotification(title, {
    body,
    tag: payload?.data?.rideId || 'cdm-update',
  });
});
