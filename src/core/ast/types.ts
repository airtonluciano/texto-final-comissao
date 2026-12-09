export type NodeType =
  | 'epigrafe'
  | 'ementa'
  | 'preambulo'
  | 'parte'
  | 'livro'
  | 'titulo'
  | 'capitulo'
  | 'secao'
  | 'subsecao'
  | 'artigo'
  | 'paragrafo'
  | 'inciso'
  | 'alinea'
  | 'item'
  | 'bloco_alteracao'
  | 'fecho'
  | 'texto_livre';

export interface ProvenanceSpan {
  sourceType: 'initial_text' | 'amendment';
  sourceId: string;
  turnNumber: number;
  startOffset: number;
  endOffset: number;
}

export interface LegislativeNode {
  id: string;
  type: NodeType;
  /** Rótulo/marcador exato no texto (ex.: "Art. 1º", "§ 2º", "Parágrafo único.", "III –", "a)") */
  label: string;
  /** Chave normalizada para endereçamento (ex.: "art.1", "art.1.par.2", "art.1.inc.III") */
  normalizedKey: string;
  /** Conteúdo literal exato do dispositivo (sem o label) */
  text: string;
  /** Linha original completa para reconstrução fiel */
  rawLine: string;
  /** Verdadeiro quando o nó pertence a bloco entre aspas alterando lei vigente (Art. 12 LC 95/98) */
  inAmendmentBlock: boolean;
  /** Indica se a linha inicia ou fecha aspas de bloco alterador */
  quotePrefix?: string;
  quoteSuffix?: string;
  status: 'active' | 'revoked' | 'vetoed';
  hasNR?: boolean;
  /** Indicação numérica/simbólica extraída para validação de sequência */
  ordinalNumber?: number;
  alphaSuffix?: string; // Ex.: "A" em "Art. 5º-A"
  isUniqueParagraph?: boolean;
  /** Identificador canônico LexML quando importado/vinculado a XML estruturado (ex.: "art2_cpt_inc7") */
  lexmlId?: string;
  /** URNs de normas externas referenciadas neste dispositivo (ex.: xlink:href no LexML) */
  externalRefUrns?: string[];
  children: LegislativeNode[];
  provenance: ProvenanceSpan[];
}

export interface PropositionMetadata {
  sourceFormat: 'lexml_zip' | 'lexml_xml' | 'docx' | 'txt' | 'pasted';
  urn?: string;
  sigla?: string;
  numero?: string;
  ano?: string;
  ementa?: string;
  sourceSha1?: string;
  declaredDeviceCount?: number;
  hasPlaceholderEpigrafe?: boolean;
}

export type StructuredDeviceActionKind = 'modify' | 'add' | 'delete';

export interface StructuredDeviceInstruction {
  kind: StructuredDeviceActionKind;
  lexmlType?: string;
  /** Alvo existente (para modify/delete) */
  targetLexmlId?: string;
  /** Âncoras de inserção (para add) */
  afterSiblingLexmlId?: string;
  beforeSiblingLexmlId?: string;
  parentLexmlId?: string;
  /** ID LexML do novo dispositivo adicionado (para referências encadeadas) */
  newLexmlId?: string;
  label: string;
  text: string;
  existsInModifiedNorm?: boolean;
  externalRefUrns?: string[];
}

export interface StructuredAmendmentData {
  sourceFormat: 'eta_pdf' | 'eta_xml';
  sourceFilename?: string;
  editMode: 'emenda' | 'emendaTextoLivre' | 'substituicaoTermo' | 'unknown';
  epigrafeTexto?: string;
  epigrafeComplemento?: string;
  authorName?: string;
  authorParty?: string;
  authorState?: string;
  commissionAcronym?: string;
  targetProposition?: {
    urn?: string;
    sigla?: string;
    numero?: string;
    ano?: string;
    ementa?: string;
  };
  commandSummary?: string;
  instructions: StructuredDeviceInstruction[];
  termReplacement?: {
    fromTerm: string;
    toTerm: string;
  };
}

export interface LegislativeDocument {
  id: string;
  title: string;
  rawInitialText: string;
  nodes: LegislativeNode[];
}

export interface AmendmentInput {
  id: string;
  label: string; // Ex.: "Emenda nº 1", "Emenda de Plenário nº 3"
  rawText: string;
  structured?: StructuredAmendmentData;
}

export type OperationType =
  | 'replace_node'
  | 'replace_substring'
  | 'insert_after'
  | 'insert_before'
  | 'insert_first_child'
  | 'delete_node'
  | 'renumber_siblings'
  | 'adjust_reference'
  | 'mark_prejudicada';

export interface ASTOperation {
  id: string;
  type: OperationType;
  /** ID do nó-alvo na AST atual (ou normalizedKey / lexmlId resolvível) */
  targetNodeId?: string;
  targetDescription?: string;
  /** Novo texto literal (para replace_node / insert_*) */
  newText?: string;
  /** Novo rótulo literal (para insert_*, ex.: "Art. 5º-A" ou "§ 3º") */
  newLabel?: string;
  /** ID LexML a preservar no nó recém-inserido */
  newLexmlId?: string;
  /** Tipo do novo nó (para insert_*) */
  newNodeType?: NodeType;
  /** Para replace_substring / adjust_reference: trecho exato existente no nó-alvo */
  targetSubstring?: string;
  /** Para replace_substring / adjust_reference: trecho exato substituto (vazio "" para supressão) */
  replacementSubstring?: string;
  /** Confirmação explícita do operador para ajuste de remissão em técnica legislativa */
  approvedReferenceAdjustment?: boolean;
  /** Justificativa / nota do operador ou do interpretador */
  reason?: string;
  /** Origem da proposição da operação */
  proposedBy: 'deterministic' | 'lexml_structured' | 'llm_byok' | 'manual';
  /** Confiança (0..1) quando gerada automaticamente */
  confidence?: number;
}

export interface VerbatimViolation {
  operationId: string;
  field: 'newText' | 'newLabel' | 'replacementSubstring' | 'targetSubstring';
  offendingText: string;
  message: string;
}

export interface VerbatimCheckResult {
  valid: boolean;
  violations: VerbatimViolation[];
  verifiedSpans: Array<{
    operationId: string;
    startOffset: number;
    endOffset: number;
    matchedText: string;
  }>;
}

export interface WordDiffChunk {
  kind: 'equal' | 'added' | 'removed';
  text: string;
}

export interface NodeDiff {
  nodeId: string;
  nodeLabel: string;
  action: 'modified' | 'added' | 'removed' | 'renumbered';
  beforeText: string;
  afterText: string;
  wordDiff: WordDiffChunk[];
}

export interface AffectedReference {
  id: string;
  sourceNodeId: string;
  sourceLabel: string;
  excerpt: string;
  referencedKey: string;
  reason: 'deleted' | 'renumbered';
  matchedText?: string;
  suggestedText?: string;
  oldTargetLabel?: string;
  newTargetLabel?: string;
}

export interface ReferenceAdjustmentRecord {
  turnNumber: number;
  sourceNodeId: string;
  sourceLabel: string;
  fromText: string;
  toText: string;
  reason: string;
  approvedByOperator: true;
}

export interface TurnSnapshot {
  turnNumber: number;
  amendmentId: string;
  amendmentLabel: string;
  amendmentRawText: string;
  status: 'applied' | 'prejudicada' | 'skipped';
  operations: ASTOperation[];
  interpreterMode: 'deterministic' | 'lexml_structured' | 'llm_byok' | 'manual';
  astBefore: LegislativeNode[];
  astAfter: LegislativeNode[];
  hashBefore: string;
  hashAfter: string;
  diffs: NodeDiff[];
  affectedReferences: AffectedReference[];
  referenceAdjustments?: ReferenceAdjustmentRecord[];
  timestamp: string;
  note?: string;
}

export type AuditSeverity = 'error' | 'warning' | 'ok';
export type AuditLayer = 'structural_lc95' | 'drafting_art11' | 'verbatim_integrity';

export interface AuditFindingExtra {
  fromText?: string;
  toText?: string;
  oldTargetLabel?: string;
  newTargetLabel?: string;
  turnNumber?: number;
}

export interface AuditFinding {
  findingKey?: string;
  ruleId: string;
  layer: AuditLayer;
  severity: AuditSeverity;
  lc95Reference: string;
  nodeId?: string;
  nodeLabel?: string;
  message: string;
  recommendation?: string;
  extra?: AuditFindingExtra;
}

export type FinalRevisionKind = 'mechanical_lc95' | 'manual_content';

export interface FinalRevisionRecord {
  id: string;
  kind: FinalRevisionKind;
  ruleId: string;
  lc95Reference: string;
  nodeId: string;
  nodeLabel: string;
  summary: string;
  beforeText: string;
  afterText: string;
  wordDiff: WordDiffChunk[];
  introducedTokens: string[];
  timestamp: string;
  astBefore: LegislativeNode[];
}

export interface DismissedAlertRecord {
  findingKey: string;
  ruleId: string;
  nodeLabel?: string;
  reason: string;
  timestamp: string;
}

export interface MechanicalFixProposal {
  findingKey: string;
  ruleId: string;
  lc95Reference: string;
  nodeId: string;
  nodeLabel: string;
  actionLabel: string;
  beforeText: string;
  afterText: string;
  wordDiff: WordDiffChunk[];
  newAst: LegislativeNode[];
}

export type IntegrityCertificateStatus =
  | 'strict_verbatim'
  | 'verbatim_with_mechanical_fixes'
  | 'manual_final_revision'
  | 'violation';

export interface VerbatimCertificate {
  status: IntegrityCertificateStatus;
  passed: boolean;
  externalWordsCount: number;
  externalTokens: string[];
  totalWordsFinal: number;
  initialTextHash: string;
  postTurnsTextHash: string;
  postTurnsPassed: boolean;
  postTurnsExternalWordsCount: number;
  finalTextHash: string;
  amendmentHashes: Array<{ amendmentId: string; label: string; sha256: string; status: string }>;
  referenceAdjustments: ReferenceAdjustmentRecord[];
  mechanicalRevisions: FinalRevisionRecord[];
  manualRevisions: FinalRevisionRecord[];
  manualExternalTokens: string[];
  turnsApplied: number;
  turnsPrejudicadas: number;
  turnsSkipped: number;
  generatedAt: string;
}

export interface QualityReport {
  score: number; // 0..100
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  summary: {
    errors: number;
    warnings: number;
    passedChecks: number;
  };
  findings: AuditFinding[];
  certificate: VerbatimCertificate;
}

export interface ConsolidationSession {
  version: string;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  initialText: string;
  initialAst: LegislativeNode[];
  propositionMeta?: PropositionMetadata;
  amendments: AmendmentInput[];
  turns: TurnSnapshot[];
  postTurnsAst?: LegislativeNode[];
  finalRevisions?: FinalRevisionRecord[];
  dismissedAlerts?: DismissedAlertRecord[];
  currentAst: LegislativeNode[];
}

export type LlmProviderType = 'gemini' | 'openai_compatible';

export interface LlmConfig {
  enabled: boolean;
  provider: LlmProviderType;
  model: string;
  /** Endpoint customizado (ex.: https://api.openai.com/v1, https://openrouter.ai/api/v1, http://localhost:11434/v1) */
  baseUrl?: string;
}
