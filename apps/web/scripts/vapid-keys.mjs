// Genera una coppia di chiavi VAPID NUOVA per la produzione e la stampa sullo schermo (non legge né scrive file).
// La riga PRIVATA è un segreto: copiala direttamente nel gestore dei segreti del server (variabili d'ambiente),
// non in un file del repository, non in una chat, non nei log. Uso:  pnpm --filter @hq/web push:keys
import webpush from 'web-push';

const k = webpush.generateVAPIDKeys();
console.log("# Chiavi VAPID nuove. La privata è un SEGRETO: solo nell'ambiente del server.");
console.log(
  '# VAPID_SUBJECT: un contatto reale (mailto: o https://), richiesto dai servizi push (Apple in particolare).',
);
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${k.privateKey}`);
console.log('VAPID_SUBJECT=mailto:tuo-contatto@tuodominio.it');
