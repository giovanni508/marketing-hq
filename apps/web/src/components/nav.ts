import {
  Archive,
  Bank,
  Broadcast,
  Buildings,
  CalendarDots,
  ChatsCircle,
  Coins,
  DeviceMobile,
  Flask,
  Hammer,
  type Icon,
  LinkSimple,
  Mountains,
  PlugsConnected,
  PuzzlePiece,
  SealCheck,
  UsersFour,
  UsersThree,
} from '@phosphor-icons/react';

/** Le voci di ogni giorno stanno sempre in vista; le altre sono in "Altro", divise per argomento. */
export type NavGroup = 'ogni-giorno' | 'lavoro' | 'collegamenti' | 'persone';

export interface NavItem {
  href: string;
  label: string;
  /** Nome più corto per la barra in basso del telefono, dove lo spazio è poco. */
  short?: string;
  icon: Icon;
  group: NavGroup;
  /** In mezza riga, cosa ci si trova: si legge in "Altro" e nella ricerca. */
  hint: string;
  /** Compare nella barra in basso su telefono. */
  primary?: boolean;
  /** Solo con il backend simulato (sessione `simulated: true`): fuori dalla simulazione la voce non esiste. */
  simulatedOnly?: boolean;
  /** Solo per il super admin di piattaforma (`Session.platformAdmin`): per gli altri la voce non esiste. */
  platformOnly?: boolean;
  /** Non per i Viewer (sola lettura): per loro la voce non esiste. */
  notForViewer?: boolean;
}

export const NAV_GROUP_LABEL: Record<NavGroup, string> = {
  'ogni-giorno': 'Ogni giorno',
  lavoro: 'Lavoro',
  collegamenti: 'Collegamenti',
  persone: 'Persone',
};

export const NAV: NavItem[] = [
  {
    href: '/caverna',
    label: 'Caverna',
    icon: Mountains,
    group: 'ogni-giorno',
    hint: 'Tutta la squadra, dal vivo',
    primary: true,
  },
  {
    // il social è il centro del lavoro: il piano editoriale viene subito dopo la Caverna (decisione 588)
    href: '/piani',
    label: 'Piani',
    icon: CalendarDots,
    group: 'ogni-giorno',
    hint: 'Il piano editoriale (PED) di tutti i clienti',
    primary: true,
  },
  {
    href: '/officina',
    label: 'Officina',
    icon: Hammer,
    group: 'ogni-giorno',
    hint: 'Cosa stanno costruendo adesso',
    primary: true,
  },
  {
    href: '/approvazioni',
    label: 'Approvazioni',
    short: 'Approva',
    icon: SealCheck,
    group: 'ogni-giorno',
    hint: 'Le consegne che aspettano il tuo ok',
    primary: true,
  },
  {
    href: '/clienti',
    label: 'Clienti',
    icon: Buildings,
    group: 'ogni-giorno',
    hint: 'Schede, stile e collegamenti dei clienti',
    primary: true,
  },
  {
    href: '/agenti',
    label: 'Agenti',
    icon: UsersFour,
    group: 'ogni-giorno',
    hint: 'I 19 agenti: cosa sanno fare e come lavorano',
  },
  {
    href: '/chat',
    label: 'Chat',
    icon: ChatsCircle,
    group: 'lavoro',
    hint: 'Tutti i canali a tutto schermo',
    primary: true,
  },
  { href: '/live', label: 'Live', icon: Broadcast, group: 'lavoro', hint: 'Lavori in corso e già finiti' },
  { href: '/costi', label: 'Costi', icon: Coins, group: 'lavoro', hint: 'Quanto consumano gli agenti' },
  {
    href: '/memoria',
    label: 'Memoria',
    icon: Archive,
    group: 'lavoro',
    hint: 'Cosa sanno dei clienti',
  },
  {
    href: '/apprendimento',
    label: 'Apprendimento',
    icon: Flask,
    group: 'lavoro',
    hint: 'Cosa imparano dalle tue correzioni',
  },
  {
    href: '/collega-claude',
    label: 'Collega Claude',
    icon: LinkSimple,
    group: 'collegamenti',
    hint: 'Il computer e l’account che fanno lavorare gli agenti',
    notForViewer: true,
  },
  {
    href: '/connessioni',
    label: 'Connessioni',
    icon: PlugsConnected,
    group: 'collegamenti',
    hint: 'Drive, GHL, Meta e gli altri servizi',
  },
  {
    href: '/skill',
    label: 'Skill',
    icon: PuzzlePiece,
    group: 'collegamenti',
    hint: 'Le capacità installate sui computer',
  },
  {
    href: '/telefono',
    label: 'Telefono',
    icon: DeviceMobile,
    group: 'collegamenti',
    hint: 'Telegram di prova',
    simulatedOnly: true,
  },
  { href: '/team', label: 'Team', icon: UsersThree, group: 'persone', hint: 'Persone, ruoli e inviti' },
  {
    href: '/agenzie',
    label: 'Agenzie',
    icon: Bank,
    group: 'persone',
    hint: 'Tutte le agenzie della piattaforma',
    platformOnly: true,
  },
];

/**
 * Le voci del menu per questa sessione: quelle "solo simulazione" si vedono solo se il backend lo dichiara, quelle
 * "solo super admin" solo con `platformAdmin: true`, quelle "non per Viewer" non a chi ha il ruolo `viewer`.
 */
export const navFor = (
  session: { simulated?: boolean; platformAdmin?: boolean } | null,
  role?: string | null,
): NavItem[] =>
  NAV.filter(
    (n) =>
      (!n.simulatedOnly || session?.simulated === true) &&
      (!n.platformOnly || session?.platformAdmin === true) &&
      (!n.notForViewer || role !== 'viewer'),
  );
