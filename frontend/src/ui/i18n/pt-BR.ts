import type { CycleEndType } from '../../core/baitSiteCycles'
import type { RecordableType } from '../../core/baitSiteRules'
import type { BaitSiteEventType, BaitSiteStatus } from '../../core/baitSiteStateMachine'
import type { SignInFailureKind } from '../../core/sessionStore'

/**
 * The species of a closed cycle's last capture, for its line (GG5 of slice F5-2d), in three ways:
 * its name; none recorded (the effective species id is null); or an id not in the catalogue
 * (never synced, or not in it yet), which says nothing rather than "sem espécie".
 */
export type CaptureSpecies =
  | { readonly kind: 'named'; readonly name: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'notInCatalogue' }

// The event types as nouns inside a sentence: lower case, no article. Every noun is feminine, and
// the sentences below use "uma / a / da / esta" on that; a masculine type needs its own template.
const eventNouns = {
  INSTALLED: 'instalação',
  ACTIVITY: 'atividade',
  CAPTURED: 'captura',
  LOST: 'perda',
  COLLECTED: 'coleta',
  REMOVED: 'retirada',
  INSPECTED: 'inspeção',
  IDENTIFIED: 'identificação',
} satisfies Record<BaitSiteEventType, string>

/**
 * What the bait was like at the refused date (invalidStatusAtDate). The order matters: the first
 * two lines depend on the type being recorded, then the status alone decides, in a switch with no
 * default, so a new status does not compile without its line.
 */
function situationAtDate(type: RecordableType, status: BaitSiteStatus, since: string): string {
  if (type === 'INSTALLED' && (status === 'ARMED' || status === 'ACTIVE' || status === 'CAPTURED'))
    return 'já havia uma isca instalada neste ponto'
  if (type === 'REMOVED' && status === 'CAPTURED')
    return `a isca tinha uma captura, de ${since} (isca com captura sai pela coleta)`
  switch (status) {
    case 'EMPTY':
      return `a isca já tinha saído do ponto em ${since}`
    case 'ARMED':
    case 'ACTIVE':
      return 'a isca ainda não tinha captura'
    case 'CAPTURED':
      return `a isca já tinha uma captura, de ${since}`
    case 'LOST':
      return `a captura tinha se perdido em ${since}`
  }
}

export const ptBR = {
  appTitle: 'MarkCamp',
  loading: 'Carregando…',
  retry: 'Tentar de novo',
  installBanner:
    'Instale o MarkCamp na tela de início para não perder registros ainda não enviados. No iPhone: Compartilhar → Adicionar à Tela de Início.',
  configError: {
    title: 'Erro de configuração',
    missingVariables: 'Variáveis de ambiente ausentes:',
  },
  signIn: {
    email: 'Email',
    password: 'Senha',
    submit: 'Entrar',
    google: 'Entrar com Google',
    sessionExpired: 'Sua sessão expirou, entre de novo',
    errors: {
      invalidCredentials: 'Email ou senha incorretos',
      invalidEmail: 'Email inválido',
      tooManyAttempts: 'Muitas tentativas. Espere um pouco e tente de novo',
      popupBlocked: 'O navegador bloqueou a janela do Google. Permita pop-ups e tente de novo',
      network: 'Sem conexão. Verifique a internet e tente de novo',
      unknown: 'Não foi possível entrar. Tente de novo',
    } satisfies Record<SignInFailureKind, string>,
  },
  home: {
    signedInAs: (email: string) => `Você entrou como ${email}`,
    signedIn: 'Você entrou',
    signOut: 'Sair',
  },
  localSession: {
    needsFirstOnline: 'O primeiro acesso neste aparelho precisa de internet.',
    failed: 'Não foi possível abrir os dados deste aparelho. Feche o app e abra de novo.',
  },
  sync: {
    syncing: 'Sincronizando…',
    // No final period: Ajustes appends ". N registros aguardando envio" when something is waiting.
    offline: 'Sem conexão agora. Seus registros ficam guardados no celular e são enviados sozinhos quando ela voltar',
    // "registros", not "projetos": the same text holds when bait sites and events are queued.
    pending: (count: number) => (count === 1 ? '1 registro aguardando envio' : `${count} registros aguardando envio`),
    notYet: 'Ainda não sincronizado',
    synced: 'Sincronizado',
    syncNow: 'Sincronizar agora',
  },
  projects: {
    title: 'Projetos',
    newProject: 'Novo projeto',
    loading: 'Carregando projetos…',
    empty: 'Nenhum projeto ainda. Toque em + para criar o primeiro.',
    nameLabel: 'Nome do projeto',
    create: 'Criar projeto',
    rejectedName: 'Não foi possível salvar este projeto: o nome não pode ficar em branco nem passar de 100 caracteres.',
    rejectedOther: 'Não foi possível salvar este projeto.',
    discard: 'Descartar',
    confirmDiscard: 'Confirmar descarte',
    cancel: 'Cancelar',
    saveFailed: 'Não foi possível salvar no aparelho. Tente de novo',
    changeFailed: 'Não foi possível alterar o registro no aparelho. Tente de novo',
  },
  nav: {
    back: 'Voltar',
    map: 'Mapa',
    list: 'Lista',
    projects: 'Projetos',
    settings: 'Ajustes',
  },
  settings: {
    title: 'Ajustes',
    syncSection: 'Sincronização',
    accountSection: 'Conta',
    signOutWarning: 'Para entrar de novo você vai precisar de internet.',
    confirmSignOut: 'Confirmar saída',
    cancel: 'Cancelar',
    version: (v: string) => `Versão ${v}`,
  },
  map: {
    empty: 'Nenhum ponto ainda. Toque em + para criar o primeiro.',
    siteCount: (count: number) => (count === 1 ? '1 isca' : `${count} iscas`),
    center: 'Centralizar na sua posição',
    centerSearching: 'Centralizar na sua posição (procurando sinal do GPS)',
    locationBlocked:
      'Localização bloqueada. Libere em Ajustes › Privacidade e Segurança › Serviços de Localização › Sites do Safari e abra o MarkCamp de novo.',
    compass: 'Bússola',
    compassDenied:
      'Bússola bloqueada. Feche o MarkCamp de vez e abra de novo: no próximo toque o iPhone pergunta outra vez.',
    compassMissing: 'Este aparelho não tem bússola.',
    compassLandscape: 'Gire o celular para usar a bússola.',
    // A stack always has two sites or more: no singular.
    stackLabel: (count: number) => `${count} iscas no mesmo ponto`,
    stackTitle: (count: number) => `${count} iscas no mesmo ponto`,
    stackClose: 'Fechar',
    // The site panel (slice F4-7).
    panelClose: 'Fechar',
    panelRecent: 'Últimos registros',
    // EE5 of slice F5-2c: compact shows only the last record while a rejection is shown.
    panelLast: 'Último registro',
    panelHistory: 'Ver histórico completo',
    // New site with the crosshair (slice F5-1).
    aimHint: 'Arraste o mapa até o lugar da isca',
    panelRejectionHint:
      'Toque em “Tentar de novo”. Se não resolver, descarte e registre outra vez. Até lá, esta isca fica sem novos registros.',
    // The X of the site panel while it shows the full history (slice F5-2a): back to the compact panel.
    closeHistory: 'Fechar histórico',
    // A tap on another site or a stack while the site panel's form is open (BB2-b of slice F5-2b).
    finishRecord: 'Salve ou cancele o registro para abrir outra isca.',
  },
  sites: {
    loading: 'Carregando pontos…',
    empty: 'Nenhum ponto ainda',
    projectNotFound: 'Projeto não encontrado',
    newSite: 'Novo ponto',
    projectRejected: 'Este projeto não foi salvo. Resolva na tela Projetos antes de registrar nele.',
    status: {
      EMPTY: 'Vazia',
      ARMED: 'Armada',
      ACTIVE: 'Com atividade',
      CAPTURED: 'Capturada',
      LOST: 'Perdida',
    } satisfies Record<BaitSiteStatus, string>,
    invalidHistory: 'Histórico inválido',
    since: (dayMonth: string) => `desde ${dayMonth}`,
    // The Lista's numbers and filter (slice F5-3b).
    statsLabel: 'Números do projeto',
    installed: (count: number) => (count === 1 ? 'instalada' : 'instaladas'),
    captures: (count: number) => (count === 1 ? 'captura' : 'capturas'),
    withoutSpecies: (count: number) => `sem espécie ${count}`,
    filter: 'Filtrar iscas',
    filterActive: (status: string) => `Filtrar iscas: ${status}`,
    filterTitle: 'Mostrar iscas',
    filterClose: 'Fechar',
    filterAll: 'Todas',
    statusPlural: {
      EMPTY: 'Vazias',
      ARMED: 'Armadas',
      ACTIVE: 'Com atividade',
      CAPTURED: 'Capturadas',
      LOST: 'Perdidas',
    } satisfies Record<BaitSiteStatus, string>,
    clearFilter: 'Limpar',
    clearFilterLabel: 'Limpar filtro',
    filterEmpty: 'Nenhuma isca nesta situação.',
    eventTypes: {
      INSTALLED: 'Instalação',
      ACTIVITY: 'Atividade',
      CAPTURED: 'Captura',
      LOST: 'Perda',
      COLLECTED: 'Coleta',
      REMOVED: 'Retirada',
      INSPECTED: 'Inspeção',
      IDENTIFIED: 'Identificação',
    } satisfies Record<BaitSiteEventType, string>,
    eventAt: (type: string, dayMonthTime: string) => `${type} de ${dayMonthTime}`,
    rejectedSite: 'Não foi possível salvar este ponto.',
    // "Não foi possível salvar: X", not "X não foi salva": every event type's name is feminine
    // today, but a masculine one later would make that sentence wrong with no compiler error.
    rejectedRecord: (event: string) => `Não foi possível salvar: ${event}.`,
    rejectedVoid: (event: string) => `Não foi possível apagar: ${event}.`,
    rejectedUnknown: 'Não foi possível salvar um registro desta isca.',
    nameLabel: 'Nome do ponto',
    changeDate: 'alterar data e hora',
    dateLabel: 'Data e hora',
    useNow: 'usar agora',
    save: 'Salvar',
    saveFailed: 'Não foi possível salvar no celular. Tente de novo.',
    // The two sides of the date window (FF1 of the fixes of slice F5-2c), as the command gives them.
    dateInFuture: 'Essa data e hora estão no futuro. Escolha uma data passada ou toque em "usar agora".',
    dateTooEarly: 'Essa data é anterior a 2000. Confira o ano.',
    recordHeading: 'Registrar',
    historyHeading: 'Histórico',
    emptyHistory: 'Nenhum registro',
    recordTitles: {
      INSTALLED: 'Registrar instalação',
      ACTIVITY: 'Registrar atividade',
      CAPTURED: 'Registrar captura',
      LOST: 'Registrar perda',
      COLLECTED: 'Registrar coleta',
      REMOVED: 'Registrar retirada',
      INSPECTED: 'Registrar inspeção',
    } satisfies Record<RecordableType, string>,
    speciesLabel: 'Espécie',
    speciesUnknown: 'Ainda não sei',
    speciesOption: (commonName: string, scientificName: string) => `${commonName} (${scientificName})`,
    // The plain refusal: no reason to give (decision DD3 of slice F5-2b; checkNewEvent's reason null).
    invalidSequence: 'Este registro não é possível nesta data. Confira a data ou apague antes o registro que impede.',
    // The reasons of a refused date (DD3), each from checkNewEvent's SequenceReason, in plain words
    // (FF1 of the fixes of slice F5-2c): they say why, and never show a status label (a lay user
    // reads "isca vazia" as an installed bait with no capture).
    invalidBeforeInstallation: (dayMonthTime: string) =>
      `A isca foi instalada em ${dayMonthTime}. Escolha uma data depois disso.`,
    // notAllowed: what the bait was like at that date, by the type being recorded and the status
    // there. type and status are the ones of the refusal; since is already formatted.
    invalidStatusAtDate: (type: RecordableType, status: BaitSiteStatus, since: string) =>
      `Não dá para registrar uma ${eventNouns[type]} nessa data: ${situationAtDate(type, status, since)}. Escolha outra data.`,
    // breaksLater: the later event cannot come right after the new one. True because the later
    // event that breaks always finds the site in the status the new event leaves (checked by
    // (t3) in baitSiteRules.test.ts).
    invalidBreaksLater: (newType: RecordableType, laterType: BaitSiteEventType, when: string) =>
      `Com essa data, esta ${eventNouns[newType]} ficaria antes da ${eventNouns[laterType]} de ${when}, e uma ${eventNouns[laterType]} não pode vir logo depois de uma ${eventNouns[newType]}. Escolha outra data ou apague antes a ${eventNouns[laterType]}.`,
    // The trash button's accessible name (decision AA10 of slice F5-2a): inside it is still a void.
    voidAction: 'Apagar registro',
    confirmVoid: 'Apagar registro',
    voidBlocked: 'Apague antes os registros que dependem deste (por exemplo, a identificação desta captura).',
    identifyAction: 'Identificar espécie',
    chooseSpecies: 'Escolha a espécie',
    identifyFailed: 'Não foi possível identificar esta captura agora.',
    captureOf: (dayMonth: string) => `captura de ${dayMonth}`,
    // The full history grouped by cycle (AA16 of slice F5-2d): a closed cycle is one line, how it
    // ended and when (GG4), then its last capture with the species that counts (GG5).
    previousCycles: 'Ciclos anteriores',
    cycleEnded: {
      COLLECTED: (dayMonth: string) => `Coletada em ${dayMonth}`,
      REMOVED: (dayMonth: string) => `Retirada em ${dayMonth}`,
      LOST: (dayMonth: string) => `Perdida em ${dayMonth}`,
    } satisfies Record<CycleEndType, (dayMonth: string) => string>,
    cycleCapture: (dayMonth: string, species: CaptureSpecies) => {
      switch (species.kind) {
        case 'named':
          return `Captura de ${dayMonth} · ${species.name}`
        case 'none':
          return `Captura de ${dayMonth} · sem espécie`
        case 'notInCatalogue':
          return `Captura de ${dayMonth}`
      }
    },
    cycleNoCapture: 'Sem captura',
  },
} as const
