export type HealthStatus = "ok" | "degraded" | "unavailable";

export interface HealthResponse {
  status: HealthStatus;
  checks: Record<string, string>;
}

export interface ResponseMeta {
  correlationId: string;
}

export interface TenantContext {
  organizationId: string;
  actorId: string | null;
  correlationId: string;
  causationId?: string | null;
}

export type PermissionKey = `${string}:${string}`;

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
}

export interface AuthenticatedOrganization {
  id: string;
  name: string;
  membershipId: string;
}

export interface AuthTokenResponse {
  data: {
    accessToken: string;
    tokenType: "Bearer";
    expiresInSeconds: number;
    user: AuthenticatedUser;
    organization: AuthenticatedOrganization;
  };
  meta: ResponseMeta;
}

export interface CurrentUserResponse {
  data: {
    user: AuthenticatedUser;
    organization: AuthenticatedOrganization;
    permissions: PermissionKey[];
  };
  meta: ResponseMeta;
}

export interface CurrentOrganizationResponse {
  data: AuthenticatedOrganization;
  meta: ResponseMeta;
}

export type OperationStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";

export interface OperationStatusResponse {
  data: {
    operationId: string;
    operationType: string;
    status: OperationStatus;
    consistency: "EVENTUAL";
    createdAt: string;
    updatedAt: string;
    errorCode: string | null;
  };
  meta: ResponseMeta;
}

export interface IntegrationEventEnvelope {
  specversion: "1.0";
  id: string;
  source: string;
  type: string;
  subject: string;
  time: string;
  tenantid: string;
  eventversion: number;
  aggregateversion: number;
  correlationid: string;
  causationid: string | null;
  classification: string;
  data: unknown;
}

export type PartyType =
  | "LEGAL_ENTITY"
  | "DEPARTMENT"
  | "SOLE_PROPRIETOR"
  | "EXTERNAL_ORGANIZATION";
export type FacilityType =
  | "FACTORY"
  | "WAREHOUSE"
  | "LABORATORY"
  | "OFFICE";
export type AttributeScope = "GLOBAL" | "TENANT";
export type AttributeValueType =
  | "TEXT"
  | "INTEGER"
  | "DECIMAL"
  | "BOOLEAN"
  | "DATE"
  | "DURATION"
  | "ENUM"
  | "MEASUREMENT"
  | "RANGE"
  | "LIST"
  | "STRUCTURED_JSON"
  | "REFERENCE";
export type RequirementLevel =
  | "REQUIRED"
  | "CONDITIONAL_REQUIRED"
  | "RECOMMENDED"
  | "OPTIONAL"
  | "PROHIBITED"
  | "NOT_APPLICABLE";

export interface CreatePartyInput {
  code: string;
  type: PartyType;
  name: string;
}

export interface CreateFacilityInput {
  partyId: string;
  code: string;
  type: FacilityType;
  name: string;
}

export interface CreateBrandInput {
  ownerPartyId: string;
  code: string;
  name: string;
}

export interface CreateProductFamilyInput {
  code: string;
  name: string;
}

export interface CreateProductDesignInput {
  familyId: string;
  code: string;
}

export interface CreateProductDesignRevisionInput {
  designId: string;
  revisionNo: number;
  content: Record<string, unknown>;
}

export interface CreateProductModelInput {
  familyId: string;
  brandId: string;
  code: string;
  name: string;
}

export interface VariantAxisInput {
  attributeDefinitionId: string;
  attributeScope: AttributeScope;
  value: unknown;
}

export interface CreateProductVariantInput {
  modelId: string;
  code: string;
  name: string;
  axes: VariantAxisInput[];
}

export interface CreateTradeItemInput {
  variantId: string;
  code: string;
  tradeLevel: "EACH" | "INNER_PACK" | "CASE" | "PALLET";
}

export interface CreateExternalIdentifierInput {
  namespace: string;
  value: string;
  subjectType: "TRADE_ITEM";
  subjectId: string;
}

export interface CreateAttributeDefinitionInput {
  key: string;
  name: string;
  valueType: AttributeValueType;
  jsonSchema: Record<string, unknown>;
  dataClass?: string;
}

export interface CreateSchemaPackInput {
  key: string;
  name: string;
}

export interface CreateSchemaPackVersionInput {
  schemaPackId: string;
  versionNo: number;
  schemaDocument: Record<string, unknown>;
}

export type RequirementCondition =
  | { op: "exists"; attribute: string }
  | {
      op: "eq" | "ne" | "gt" | "gte" | "lt" | "lte";
      attribute: string;
      value: unknown;
    }
  | {
      op: "in" | "not_in";
      attribute: string;
      values: unknown[];
    }
  | { op: "not"; arg: RequirementCondition }
  | { op: "and" | "or"; args: RequirementCondition[] };

export interface CreateAttributeRequirementInput {
  schemaPackVersionId: string;
  attributeDefinitionId: string;
  attributeScope: AttributeScope;
  level: RequirementLevel;
  condition?: RequirementCondition;
  contextSignature?: string;
}

export interface ProductCoreCommandResponse {
  data: {
    id: string;
    resourceType: string;
    version: number;
    status?: string;
  };
  meta: ResponseMeta;
}

export interface PartyResponse {
  data: {
    id: string;
    code: string;
    type: PartyType;
    name: string;
    status: "ACTIVE" | "SUSPENDED" | "INACTIVE";
    version: number;
    createdAt: string;
    updatedAt: string;
  };
  meta: ResponseMeta;
}

export interface AttributeDefinitionListResponse {
  data: Array<{
    id: string;
    scope: AttributeScope;
    key: string;
    name: string;
    valueType: AttributeValueType;
    dataClass: string;
    version: number;
  }>;
  meta: ResponseMeta;
}

export type AllowedAssetMime =
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  | "application/pdf"
  | "image/png"
  | "image/jpeg";

export type AssetSubjectType =
  | "PARTY"
  | "BRAND"
  | "PRODUCT_FAMILY"
  | "PRODUCT_DESIGN"
  | "PRODUCT_MODEL"
  | "PRODUCT_VARIANT"
  | "TRADE_ITEM";

export type ImportCandidateType =
  | "PRODUCT_FAMILY"
  | "PRODUCT_MODEL"
  | "PRODUCT_VARIANT"
  | "TRADE_ITEM";

export interface PrepareStorageObjectInput {
  sha256: string;
  size: number;
  mime: AllowedAssetMime;
}

export interface PrepareStorageObjectResponse {
  data: {
    id: string;
    objectKey: string;
    uploadUrl: string;
    expiresInSeconds: number;
    expiresAt: string;
    version: number;
    status: "PREPARED";
  };
  meta: ResponseMeta;
}

export interface EventualCommandResponse {
  data: {
    id: string;
    operationId: string;
    consistency: "EVENTUAL";
    version: number;
    status: string;
    etag?: string;
    uploadedAt?: string;
  };
  meta: ResponseMeta;
}

export interface CreateDigitalAssetInput {
  code: string;
  assetType: "FILE" | "IMAGE" | "DOCUMENT" | "IMPORT";
}

export interface CreateAssetVersionInput {
  storageObjectId: string;
  versionNo: number;
}

export interface CreateAssetSubjectLinkInput {
  subjectType: AssetSubjectType;
  subjectId: string;
  role: "PRIMARY" | "SUPPORTING" | "SOURCE";
}

export interface CreateDocumentInput {
  code: string;
  documentType: "GENERAL" | "IMPORT_SOURCE";
}

export interface CreateDocumentVersionInput {
  versionNo: number;
  storageObjectId: string;
  title?: string;
}

export interface CreateImportBatchInput {
  assetVersionId: string;
  documentVersionId: string;
}

export interface AssetCommandResponse {
  data: {
    id: string;
    resourceType: string;
    version: number;
    status?: string;
  };
  meta: ResponseMeta;
}

export interface ImportBatchResponse {
  data: {
    id: string;
    assetVersionId: string;
    documentVersionId: string;
    status: string;
    failureCode: string | null;
    failureSummary: string | null;
    version: number;
    createdAt: string;
    updatedAt: string;
  };
  meta: ResponseMeta;
}

export interface ImportCandidatePromotionResponse {
  data: {
    id: string;
    status: "PROMOTED";
    promotedAt: string;
    promotedBy: string;
    version: number;
  };
  meta: ResponseMeta;
}

export type FactSubjectType =
  | "PRODUCT_FAMILY"
  | "PRODUCT_MODEL"
  | "PRODUCT_VARIANT"
  | "TRADE_ITEM"
  | "FACILITY";
export type FactRevisionStatus =
  | "DRAFT"
  | "CANDIDATE"
  | "PENDING_REVIEW"
  | "VERIFIED"
  | "REJECTED"
  | "CONFLICTED"
  | "EXPIRED"
  | "SUPERSEDED";
export type EvidenceType =
  | "DOCUMENT"
  | "CERTIFICATE"
  | "LAB_REPORT"
  | "TEST_REPORT"
  | "REGISTRATION"
  | "DECLARATION"
  | "OTHER";
export type EvidenceScope =
  | "GENERAL"
  | FactSubjectType;
export type EvidenceRelation =
  | "SUPPORTS"
  | "PARTIALLY_SUPPORTS"
  | "CONTRADICTS"
  | "SUPERSEDES"
  | "CONTEXT_ONLY";

export type FactTypedValue =
  | { valueType: "TEXT"; textValue: string }
  | { valueType: "INTEGER"; integerValue: string }
  | { valueType: "DECIMAL"; decimalValue: string }
  | { valueType: "BOOLEAN"; booleanValue: boolean }
  | { valueType: "DATE"; dateValue: string }
  | { valueType: "DURATION"; durationSeconds: string }
  | { valueType: "ENUM"; enumValue: string }
  | {
      valueType: "MEASUREMENT";
      measurementValue: string;
      unitCode: string;
    }
  | {
      valueType: "RANGE";
      rangeMin: string;
      rangeMax: string;
      unitCode: string;
    }
  | { valueType: "LIST"; jsonValue: unknown[] }
  | { valueType: "STRUCTURED_JSON"; jsonValue: Record<string, unknown> }
  | {
      valueType: "REFERENCE";
      referenceType: string;
      referenceId: string;
    };

export interface CreateFactInput {
  subjectType: FactSubjectType;
  subjectId: string;
  attributeDefinitionId: string;
  attributeScope: AttributeScope;
  value: FactTypedValue;
  sourceType: "MANUAL" | "IMPORT_CANDIDATE";
  sourceReference?: string;
  validFrom?: string;
  validUntil?: string;
}

export interface CreateFactRevisionInput {
  value: FactTypedValue;
  sourceType: "MANUAL" | "IMPORT_CANDIDATE";
  sourceReference?: string;
  validFrom?: string;
  validUntil?: string;
}

export interface CreateEvidenceInput {
  code: string;
  evidenceType: EvidenceType;
  scope: EvidenceScope;
  scopeSubjectId?: string;
  summary?: string;
  validFrom?: string;
  validUntil?: string;
}

export interface CreateEvidenceRevisionInput {
  scope: EvidenceScope;
  scopeSubjectId?: string;
  summary?: string;
  validFrom?: string;
  validUntil?: string;
}

export interface CreateEvidenceDocumentLinkInput {
  documentVersionId: string;
  sourceAnchorId: string;
}

export interface CreateFactEvidenceLinkInput {
  evidenceRevisionId: string;
  relation: EvidenceRelation;
}

export interface CreateStewardshipAssignmentInput {
  subjectType: "FACT_RECORD" | "EVIDENCE";
  subjectId: string;
  memberId: string;
  role: "OWNER" | "STEWARD" | "REVIEWER";
  validFrom: string;
  validUntil?: string;
}

export interface CreateReviewDecisionInput {
  decision: "PARTIAL_APPROVE" | "APPROVE" | "REJECT" | "REQUEST_CHANGES";
  reason: string;
  fieldPaths?: string[];
}

export interface ResolveFactConflictInput {
  candidateRevisionId: string;
  resolution:
    | "KEEP_CURRENT"
    | "SUPERSEDE_WITH_CANDIDATE"
    | "REJECT_CANDIDATE";
  reviewTaskId: string;
  reviewTaskVersion: number;
  issueId: string;
  issueVersion: number;
  reason: string;
}

export interface VerifyRevisionInput {
  reviewTaskId: string;
  reviewTaskVersion: number;
  reason: string;
}

export interface ResolveDataQualityIssueInput {
  reason: string;
}

export interface KnowledgeCommandResponse {
  data: {
    id: string;
    resourceType: string;
    version: number;
    status: string;
    revisionId?: string;
  };
  meta: ResponseMeta;
}

export type AIRiskLevel = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export interface CreateAITaskDefinitionRequest {
  key: string;
  name: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  riskLevel: AIRiskLevel;
  allowedPurposes: string[];
}

export interface CreateAIPromptVersionRequest {
  templateContent: string;
  variableSchema: Record<string, unknown>;
}

export type AICommandResponse = {
  data:
    | {
        id: string;
        resourceType: "AI_TASK_DEFINITION";
        key: string;
        version: number;
        status: "DRAFT";
      }
    | {
        id: string;
        resourceType: "AI_PROMPT_VERSION";
        taskDefinitionId: string;
        version: number;
        status: "DRAFT";
      };
  meta: ResponseMeta;
};

export interface AIOutputCandidateCommandResponse {
  data: {
    id: string;
    resourceType: "AI_OUTPUT_CANDIDATE";
    previousStatus:
      | "GENERATED"
      | "REVIEW_REQUIRED"
      | "ACCEPTED";
    status:
      | "REVIEW_REQUIRED"
      | "ACCEPTED"
      | "REJECTED"
      | "ARCHIVED";
    version: number;
  };
  meta: ResponseMeta;
}

export type AISyntheticSourceType =
  | "BRAND"
  | "FACILITY"
  | "PRODUCT_FAMILY"
  | "PRODUCT_MODEL"
  | "PRODUCT_VARIANT"
  | "TRADE_ITEM";

export interface ExecuteSyntheticAIRunRequest {
  promptVersionId: string;
  purpose: string;
  sourceType: AISyntheticSourceType;
  sourceId: string;
}

export interface ActivateAITaskDefinitionResponse {
  data: {
    id: string;
    resourceType: "AI_TASK_DEFINITION";
    previousStatus: "DRAFT";
    status: "ACTIVE";
    version: number;
  };
  meta: ResponseMeta;
}

export interface ApproveAIPromptVersionResponse {
  data: {
    id: string;
    taskDefinitionId: string;
    resourceType: "AI_PROMPT_VERSION";
    previousStatus: "DRAFT";
    status: "APPROVED";
    version: number;
  };
  meta: ResponseMeta;
}

export interface ExecuteSyntheticAIRunResponse {
  data: {
    runId: string;
    runStatus: "COMPLETED";
    runVersion: 3;
    contextSnapshotId: string;
    candidate: {
      id: string;
      type: "SYNTHETIC_RESULT";
      status: "GENERATED";
      version: 1;
    };
    usage: {
      id: string;
      executorType: "SYNTHETIC_STUB";
      inputUnits: number;
      outputUnits: number;
      latencyMs: 0;
      estimatedCost: "0.000000";
      currency: "USD";
    };
  };
  meta: ResponseMeta;
}

export type CountryStatus = "ACTIVE" | "INACTIVE";
export type MarketStatus = "DRAFT" | "ACTIVE" | "RETIRED";
export type MarketSegmentType =
  | "CUSTOMER"
  | "USE_CASE"
  | "PRICE_BAND"
  | "GEOGRAPHY"
  | "OTHER";
export type MarketChannelType =
  | "DIRECT_SALES"
  | "DISTRIBUTOR"
  | "RETAIL"
  | "MARKETPLACE"
  | "SOCIAL_COMMERCE"
  | "B2B_PLATFORM"
  | "OTHER";
export type MarketObservationSourceType =
  | "SYNTHETIC_DATASET"
  | "MANUAL_RESEARCH"
  | "PUBLIC_REPORT"
  | "LICENSED_DATASET"
  | "OTHER";
export type MarketObservationStatus =
  | "DRAFT"
  | "PUBLISHED"
  | "SUPERSEDED";

export interface CreateMarketRequest {
  key: string;
  name: string;
  countryId?: string;
  currencyCode: string;
  locale: string;
  timezone: string;
}

export interface CreateMarketSegmentRequest {
  key: string;
  name: string;
  segmentType: MarketSegmentType;
  definition: string;
  criteria: Record<string, unknown>;
}

export interface CreateMarketChannelRequest {
  key: string;
  name: string;
  channelType: MarketChannelType;
}

export interface MarketObservationContentRequest {
  marketId: string;
  segmentId?: string;
  channelId?: string;
  sourceType: MarketObservationSourceType;
  sourceReference: string;
  sourceSnapshotHash: string;
  metricKey: string;
  metricValue: string;
  unitCode: string;
  geographyScope: string;
  geographyCode: string;
  method: string;
  licenseType: string;
  allowedUsage: Record<string, unknown>;
  observedAt: string;
  collectedAt: string;
}

export interface CreateMarketObservationRequest
  extends MarketObservationContentRequest {
  observationKey: string;
}

export type SupersedeMarketObservationRequest = Omit<
  MarketObservationContentRequest,
  "marketId"
>;

export interface CountryResource {
  id: string;
  alpha2: string;
  alpha3: string;
  numericCode: string;
  name: string;
  officialName: string | null;
  regionCode: string | null;
  subregionCode: string | null;
  status: CountryStatus;
  version: 1;
}

export interface MarketResource {
  id: string;
  key: string;
  name: string;
  countryId: string | null;
  currencyCode: string;
  locale: string;
  timezone: string;
  status: MarketStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface MarketSegmentResource {
  id: string;
  marketId: string;
  key: string;
  name: string;
  segmentType: MarketSegmentType;
  definition: string;
  criteria: Record<string, unknown>;
  status: MarketStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface MarketChannelResource {
  id: string;
  marketId: string;
  key: string;
  name: string;
  channelType: MarketChannelType;
  status: MarketStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface MarketObservationResource {
  id: string;
  marketId: string;
  segmentId: string | null;
  channelId: string | null;
  observationKey: string;
  revisionNo: number;
  supersedesObservationId: string | null;
  sourceType: MarketObservationSourceType;
  sourceReference: string;
  sourceSnapshotHash: string;
  metricKey: string;
  metricValue: string;
  unitCode: string;
  geographyScope: string;
  geographyCode: string;
  method: string;
  licenseType: string;
  allowedUsage: Record<string, unknown>;
  observedAt: string;
  collectedAt: string;
  status: MarketObservationStatus;
  version: number;
  publishedAt: string | null;
  supersededAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MarketCommandResponse {
  data: {
    id: string;
    resourceType:
      | "MARKET"
      | "MARKET_SEGMENT"
      | "MARKET_CHANNEL"
      | "MARKET_OBSERVATION";
    status: MarketStatus | MarketObservationStatus;
    version: number;
    revisionNo?: number;
  };
  meta: ResponseMeta;
}

export interface MarketPageMeta extends ResponseMeta {
  nextCursor: string | null;
}

export interface CountryResponse {
  data: CountryResource;
  meta: ResponseMeta;
}

export interface CountryListResponse {
  data: CountryResource[];
  meta: MarketPageMeta;
}

export interface MarketResponse {
  data: MarketResource;
  meta: ResponseMeta;
}

export interface MarketListResponse {
  data: MarketResource[];
  meta: MarketPageMeta;
}

export interface MarketSegmentListResponse {
  data: MarketSegmentResource[];
  meta: MarketPageMeta;
}

export interface MarketChannelListResponse {
  data: MarketChannelResource[];
  meta: MarketPageMeta;
}

export interface MarketObservationResponse {
  data: MarketObservationResource;
  meta: ResponseMeta;
}

export interface MarketObservationListResponse {
  data: MarketObservationResource[];
  meta: MarketPageMeta;
}

export type OpportunityCandidateSourceType =
  | "HUMAN_PROPOSED"
  | "AI_GENERATED";
export type OpportunityCandidateStatus =
  | "PROPOSED"
  | "PENDING_REVIEW"
  | "ACCEPTED"
  | "REJECTED"
  | "EXPIRED";
export type OpportunitySupportSourceType =
  | "FACT_REVISION"
  | "EVIDENCE_REVISION"
  | "MARKET_OBSERVATION";
export type OpportunitySupportRelation =
  | "SUPPORTS"
  | "CONTRADICTS"
  | "CONTEXT_ONLY";
export type OpportunityHypothesisStatus =
  | "DRAFT"
  | "READY_FOR_ASSESSMENT"
  | "ACTIVE"
  | "SUPPORTED"
  | "NOT_SUPPORTED"
  | "INCONCLUSIVE"
  | "RETIRED";

export interface OpportunitySupportReference {
  sourceType: OpportunitySupportSourceType;
  sourceId: string;
  sourceVersion: number;
  relation: OpportunitySupportRelation;
}

export interface CreateHumanOpportunityCandidateRequest {
  marketId: string;
  segmentId?: string | null;
  proposedOwnerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  proposedSupportLinks: OpportunitySupportReference[];
}

export interface CreateAIOpportunityCandidateRequest {
  aiOutputCandidateId: string;
}

export interface OpportunityReasonRequest {
  reason: string;
}

export type AddOpportunitySupportLinkRequest = OpportunitySupportReference;

export interface CreateOpportunityAssessmentRequest {
  potentialScore: number;
  evidenceConfidenceScore: number;
  executionRiskScore: number;
  complianceBlocked: boolean;
  commercialThresholdMet: boolean;
  summary: string;
}

export interface ActivateOpportunityHypothesisRequest {
  assessmentId: string;
  reason: string;
}

export interface ConcludeOpportunityHypothesisRequest
  extends ActivateOpportunityHypothesisRequest {
  outcome: "SUPPORTED" | "NOT_SUPPORTED" | "INCONCLUSIVE";
}

export interface OpportunityCandidateResource {
  id: string;
  marketId: string;
  segmentId: string | null;
  sourceType: OpportunityCandidateSourceType;
  aiOutputCandidateId: string | null;
  proposedOwnerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  proposedSupportLinks: OpportunitySupportReference[];
  status: OpportunityCandidateStatus;
  reviewReason: string | null;
  reviewedByMemberId: string | null;
  reviewedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface OpportunityHypothesisResource {
  id: string;
  candidateId: string;
  marketId: string;
  segmentId: string | null;
  ownerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  status: OpportunityHypothesisStatus;
  version: number;
  activatedAt: string | null;
  concludedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpportunityHypothesisDetailResource
  extends OpportunityHypothesisResource {
  activationReason: string | null;
  conclusionReason: string | null;
  retirementReason: string | null;
}

export interface OpportunitySupportLinkResource {
  id: string;
  hypothesisId: string;
  sourceType: OpportunitySupportSourceType;
  sourceId: string;
  sourceVersion: number;
  relation: OpportunitySupportRelation;
  createdByMemberId: string;
  createdAt: string;
}

export interface OpportunityAssessmentResource {
  id: string;
  hypothesisId: string;
  assessmentNo: number;
  hypothesisVersion: number;
  supportSnapshot: Record<string, unknown>;
  supportSnapshotHash: string;
  potentialScore: number;
  evidenceConfidenceScore: number;
  executionRiskScore: number;
  complianceBlocked: boolean;
  commercialThresholdMet: boolean;
  summary: string;
  assessedByMemberId: string;
  createdAt: string;
  version: 1;
}

export interface OpportunityCommandResponse {
  data: {
    id: string;
    resourceType:
      | "OPPORTUNITY_CANDIDATE"
      | "OPPORTUNITY_HYPOTHESIS"
      | "OPPORTUNITY_SUPPORT_LINK"
      | "OPPORTUNITY_ASSESSMENT";
    status: string;
    version: number;
    hypothesisId?: string;
    assessmentNo?: number;
  };
  meta: ResponseMeta;
}

export interface OpportunityCandidateResponse {
  data: OpportunityCandidateResource;
  meta: ResponseMeta;
}

export interface OpportunityCandidateListResponse {
  data: OpportunityCandidateResource[];
  meta: MarketPageMeta;
}

export interface OpportunityHypothesisResponse {
  data: OpportunityHypothesisDetailResource;
  meta: ResponseMeta;
}

export interface OpportunityHypothesisListResponse {
  data: OpportunityHypothesisResource[];
  meta: MarketPageMeta;
}

export interface OpportunitySupportLinkListResponse {
  data: OpportunitySupportLinkResource[];
  meta: MarketPageMeta;
}

export interface OpportunityAssessmentListResponse {
  data: OpportunityAssessmentResource[];
  meta: MarketPageMeta;
}

export type ExperimentStatus =
  | "DRAFT"
  | "READY"
  | "ACTIVE"
  | "COMPLETED"
  | "CANCELLED";
export type ExperimentRunStatus =
  | "PLANNED"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELLED";
export type ExperimentLearningOutcome =
  | "SUPPORTS_HYPOTHESIS"
  | "WEAKENS_HYPOTHESIS"
  | "INCONCLUSIVE"
  | "OPERATIONAL_ONLY";
export type ExperimentLearningStatus =
  | "PROPOSED"
  | "PENDING_REVIEW"
  | "ACCEPTED"
  | "REJECTED";

export interface CreateExperimentRequest {
  hypothesisId: string;
  ownerMemberId: string;
  title: string;
  objective: string;
  method: string;
  successCriteria: string;
  failureCriteria: string;
  measurementPlan: Record<string, unknown>;
}
export interface UpdateExperimentRequest {
  ownerMemberId?: string;
  title?: string;
  objective?: string;
  method?: string;
  successCriteria?: string;
  failureCriteria?: string;
  measurementPlan?: Record<string, unknown>;
}
export interface CreateExperimentRunRequest {
  operatorMemberId: string;
  executionContext: Record<string, unknown>;
}
export interface RecordExperimentMeasurementRequest {
  metricKey: string;
  metricLabel: string;
  value: unknown;
  unit?: string | null;
  observedAt: string;
}
export interface CreateExperimentLearningRequest {
  outcome: ExperimentLearningOutcome;
  statement: string;
  implication: string;
}
export interface ExperimentReasonRequest { reason: string }

export interface ExperimentResource {
  id: string;
  hypothesisId: string;
  ownerMemberId: string;
  title: string;
  status: ExperimentStatus;
  version: number;
  hypothesisVersion: number | null;
  hypothesisSnapshotHash: string | null;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ExperimentDetailResource extends ExperimentResource {
  objective: string;
  method: string;
  successCriteria: string;
  failureCriteria: string;
  measurementPlan: Record<string, unknown>;
  hypothesisSnapshot: Record<string, unknown> | null;
  cancellationReason: string | null;
}
export interface ExperimentRunResource {
  id: string;
  experimentId: string;
  runNo: number;
  operatorMemberId: string;
  status: ExperimentRunStatus;
  version: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ExperimentRunDetailResource extends ExperimentRunResource {
  executionContext: Record<string, unknown>;
  failureReason: string | null;
  cancellationReason: string | null;
}
export interface ExperimentMeasurementResource {
  id: string;
  experimentId: string;
  runId: string;
  measurementNo: number;
  metricKey: string;
  metricLabel: string;
  value: unknown;
  unit: string | null;
  observedAt: string;
  recordedByMemberId: string;
  payloadHash: string;
  createdAt: string;
  version: 1;
}
export interface ExperimentLearningResource {
  id: string;
  experimentId: string;
  hypothesisId: string;
  learningNo: number;
  proposedByMemberId: string;
  outcome: ExperimentLearningOutcome;
  status: ExperimentLearningStatus;
  version: number;
  experimentSnapshotHash: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ExperimentLearningDetailResource extends ExperimentLearningResource {
  reviewedByMemberId: string | null;
  statement: string;
  implication: string;
  acceptanceReason: string | null;
  rejectionReason: string | null;
  experimentSnapshot: Record<string, unknown>;
}
export interface ExperimentCommandResponse {
  data: {
    id: string;
    resourceType:
      | "EXPERIMENT"
      | "EXPERIMENT_RUN"
      | "EXPERIMENT_MEASUREMENT"
      | "EXPERIMENT_LEARNING";
    status: string;
    version: number;
    experimentId?: string;
    runId?: string;
    runNo?: number;
    measurementNo?: number;
    learningNo?: number;
    payloadHash?: string;
  };
  meta: ResponseMeta;
}
export interface ExperimentResponse { data: ExperimentDetailResource; meta: ResponseMeta }
export interface ExperimentListResponse { data: ExperimentResource[]; meta: MarketPageMeta }
export interface ExperimentRunResponse { data: ExperimentRunDetailResource; meta: ResponseMeta }
export interface ExperimentRunListResponse { data: ExperimentRunResource[]; meta: MarketPageMeta }
export interface ExperimentMeasurementListResponse { data: ExperimentMeasurementResource[]; meta: MarketPageMeta }
export interface ExperimentLearningResponse { data: ExperimentLearningDetailResource; meta: ResponseMeta }
export interface ExperimentLearningListResponse { data: ExperimentLearningResource[]; meta: MarketPageMeta }

export type CommerceIntentType =
  | "PRODUCT_DISCOVERY"
  | "SERVICE_OFFER"
  | "CUSTOMER_ENGAGEMENT"
  | "INTERNAL_PROCESS"
  | "OTHER";
export type CommerceIntentStatus =
  | "PROPOSED"
  | "PENDING_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "ARCHIVED";
export type CommerceAdapterType = "ERP" | "CRM" | "ECOMMERCE" | "MES" | "OTHER";
export type CommerceAdapterRequestStatus =
  | "DRAFT"
  | "READY"
  | "SUBMITTED"
  | "ACCEPTED"
  | "REJECTED"
  | "COMPLETED";

export interface CreateCommerceIntentRequest {
  sourceLearningId: string;
  ownerMemberId: string;
  title: string;
  description: string;
  intentType: CommerceIntentType;
}
export interface CreateCommerceAdapterRequestRequest {
  commerceIntentId: string;
  adapterType: CommerceAdapterType;
  operationType: string;
  requestSchema: Record<string, unknown>;
}
export interface CommerceReasonRequest { reason: string }
export interface CommerceIntentResource {
  id: string;
  sourceLearningId: string;
  sourceExperimentId: string;
  title: string;
  description: string;
  intentType: CommerceIntentType;
  status: CommerceIntentStatus;
  ownerMemberId: string;
  approvedByMemberId: string | null;
  approvalReason: string | null;
  snapshotHash: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceAdapterRequestResource {
  id: string;
  commerceIntentId: string;
  adapterType: CommerceAdapterType;
  operationType: string;
  requestSchema: Record<string, unknown>;
  status: CommerceAdapterRequestStatus;
  requestedByMemberId: string;
  reviewedByMemberId: string | null;
  reviewReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceCommandResponse {
  data: {
    id: string;
    resourceType: "COMMERCE_INTENT" | "COMMERCE_ADAPTER_REQUEST";
    status: string;
    version: number;
    snapshotHash?: string;
    commerceIntentId?: string;
  };
  meta: ResponseMeta;
}
export interface CommerceIntentResponse { data: CommerceIntentResource; meta: ResponseMeta }
export interface CommerceIntentListResponse { data: CommerceIntentResource[]; meta: MarketPageMeta }
export interface CommerceAdapterRequestResponse { data: CommerceAdapterRequestResource; meta: ResponseMeta }
export interface CommerceAdapterRequestListResponse { data: CommerceAdapterRequestResource[]; meta: MarketPageMeta }

export type CommercialCatalogItemType = "PRODUCT" | "SERVICE" | "HYBRID" | "INTERNAL_CAPABILITY" | "OTHER";
export type CommercialCatalogItemStatus = "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "RETIRED";
export type CommercialOfferType = "ONE_TIME" | "SUBSCRIPTION" | "USAGE_BASED" | "PROJECT_BASED" | "FRAMEWORK_AGREEMENT" | "OTHER";
export type CommercialFulfillmentModel = "DIGITAL" | "REMOTE_SERVICE" | "ON_SITE_SERVICE" | "PHYSICAL_DELIVERY" | "HYBRID" | "INTERNAL" | "OTHER";
export type CommercialOfferStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "ARCHIVED";

export interface CreateCommercialCatalogItemRequest {
  sourceIntentId: string;
  sourceAdapterRequestId?: string | null;
  itemType: CommercialCatalogItemType;
  classificationKey: string;
  title: string;
  description: string;
  specificationSchema: Record<string, unknown>;
  ownerMemberId: string;
}
export interface UpdateCommercialCatalogItemRequest {
  itemType?: CommercialCatalogItemType;
  classificationKey?: string;
  title?: string;
  description?: string;
  specificationSchema?: Record<string, unknown>;
  ownerMemberId?: string;
}
export interface CreateCommercialOfferRequest {
  catalogItemId: string;
  offerType: CommercialOfferType;
  fulfillmentModel: CommercialFulfillmentModel;
  title: string;
  summary: string;
  scopeOfSupply: string;
  eligibilityCriteria: string;
  serviceLevelTerms: string;
  customerResponsibilities: string;
  providerResponsibilities: string;
  exclusions: string;
  ownerMemberId: string;
}
export interface UpdateCommercialOfferRequest {
  offerType?: CommercialOfferType;
  fulfillmentModel?: CommercialFulfillmentModel;
  title?: string;
  summary?: string;
  scopeOfSupply?: string;
  eligibilityCriteria?: string;
  serviceLevelTerms?: string;
  customerResponsibilities?: string;
  providerResponsibilities?: string;
  exclusions?: string;
  ownerMemberId?: string;
}
export interface CommercialReviewReasonRequest { reason: string }
export interface CommercialCatalogItemResource {
  id: string;
  sourceIntentId: string;
  sourceAdapterRequestId: string | null;
  itemType: CommercialCatalogItemType;
  classificationKey: string;
  title: string;
  status: CommercialCatalogItemStatus;
  ownerMemberId: string;
  sourceSnapshotHash: string;
  version: number;
  activatedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CommercialCatalogItemDetailResource extends CommercialCatalogItemResource {
  description: string;
  specificationSchema: Record<string, unknown>;
  reviewedByMemberId: string | null;
  reviewReason: string | null;
  sourceIntentVersion: number;
  sourceIntentStatus: CommerceIntentStatus;
  sourceIntentSnapshotHash: string;
  sourceAdapterRequestVersion: number | null;
  sourceAdapterRequestStatus: CommerceAdapterRequestStatus | null;
}
export interface CommercialOfferResource {
  id: string;
  catalogItemId: string;
  offerType: CommercialOfferType;
  fulfillmentModel: CommercialFulfillmentModel;
  title: string;
  summary: string;
  status: CommercialOfferStatus;
  ownerMemberId: string;
  catalogSnapshotHash: string;
  offerContentHash: string;
  version: number;
  approvedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CommercialOfferDetailResource extends CommercialOfferResource {
  scopeOfSupply: string;
  eligibilityCriteria: string;
  serviceLevelTerms: string;
  customerResponsibilities: string;
  providerResponsibilities: string;
  exclusions: string;
  reviewedByMemberId: string | null;
  reviewReason: string | null;
  catalogItemVersion: number;
  catalogItemStatus: CommercialCatalogItemStatus;
  catalogItemSourceSnapshotHash: string;
  catalogItemPayloadHash: string;
}
export interface CommercialCommandResponse {
  data: {
    id: string;
    resourceType: "COMMERCE_CATALOG_ITEM" | "COMMERCE_OFFER";
    status: string;
    version: number;
    sourceSnapshotHash?: string;
    catalogSnapshotHash?: string;
    offerContentHash?: string;
    catalogItemId?: string;
  };
  meta: ResponseMeta;
}
export interface CommercialCatalogItemResponse { data: CommercialCatalogItemDetailResource; meta: ResponseMeta }
export interface CommercialCatalogItemListResponse { data: CommercialCatalogItemResource[]; meta: MarketPageMeta }
export interface CommercialOfferResponse { data: CommercialOfferDetailResource; meta: ResponseMeta }
export interface CommercialOfferListResponse { data: CommercialOfferResource[]; meta: MarketPageMeta }

export type PricingModel = "FIXED" | "TIERED" | "USAGE_BASED" | "QUOTE_ONLY" | "INTERNAL_TRANSFER" | "OTHER";
export type PriceDefinitionStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "ARCHIVED";
export type CapacityModel = "FINITE" | "UNLIMITED" | "MANUAL_APPROVAL" | "OTHER";
export type CapacityPlanStatus = "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "RETIRED";

export interface CreatePriceDefinitionRequest {
  offerId: string;
  priceKey: string;
  pricingModel: PricingModel;
  currencyCode?: string | null;
  amountMinor?: string | null;
  billingUnitKey?: string | null;
  pricingTerms: Record<string, unknown>;
  validFrom?: string | null;
  validUntil?: string | null;
  ownerMemberId: string;
}
export interface UpdatePriceDefinitionRequest {
  priceKey?: string;
  pricingModel?: PricingModel;
  currencyCode?: string | null;
  amountMinor?: string | null;
  billingUnitKey?: string | null;
  pricingTerms?: Record<string, unknown>;
  validFrom?: string | null;
  validUntil?: string | null;
  ownerMemberId?: string;
}
export interface CreateCapacityPlanRequest {
  offerId: string;
  capacityKey: string;
  capacityModel: CapacityModel;
  capacityUnitKey: string;
  capacityLimit?: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  capacityTerms: Record<string, unknown>;
  ownerMemberId: string;
}
export interface UpdateCapacityPlanRequest {
  capacityKey?: string;
  capacityModel?: CapacityModel;
  capacityUnitKey?: string;
  capacityLimit?: string | null;
  windowStart?: string | null;
  windowEnd?: string | null;
  capacityTerms?: Record<string, unknown>;
  ownerMemberId?: string;
}
export interface PricingCapacityReviewRequest { reason: string }
export interface PriceDefinitionResource {
  id: string; offerId: string; priceKey: string; pricingModel: PricingModel;
  currencyCode: string | null; amountMinor: string | null; billingUnitKey: string | null;
  validFrom: string | null; validUntil: string | null; status: PriceDefinitionStatus;
  ownerMemberId: string; version: number; approvedAt: string | null; archivedAt: string | null;
  createdAt: string; updatedAt: string;
}
export interface PriceDefinitionDetailResource extends PriceDefinitionResource {
  pricingTerms: Record<string, unknown>; reviewedByMemberId: string | null; reviewReason: string | null;
  offerVersion: number; offerStatus: CommercialOfferStatus; offerContentHash: string;
  offerCatalogSnapshotHash: string; offerSnapshotHash: string; priceContentHash: string;
}
export interface CapacityPlanResource {
  id: string; offerId: string; capacityKey: string; capacityModel: CapacityModel;
  capacityUnitKey: string; capacityLimit: string | null; windowStart: string | null; windowEnd: string | null;
  status: CapacityPlanStatus; ownerMemberId: string; version: number; activatedAt: string | null;
  retiredAt: string | null; createdAt: string; updatedAt: string;
}
export interface CapacityPlanDetailResource extends CapacityPlanResource {
  capacityTerms: Record<string, unknown>; reviewedByMemberId: string | null; reviewReason: string | null;
  offerVersion: number; offerStatus: CommercialOfferStatus; offerContentHash: string;
  offerCatalogSnapshotHash: string; offerSnapshotHash: string; capacityContentHash: string;
}
export interface PricingCapacityCommandResponse {
  data: { id: string; resourceType: "COMMERCE_PRICE_DEFINITION" | "COMMERCE_CAPACITY_PLAN"; status: string; version: number; offerId: string; offerSnapshotHash: string; contentHash: string };
  meta: ResponseMeta;
}
export interface PriceDefinitionResponse { data: PriceDefinitionDetailResource; meta: ResponseMeta }
export interface PriceDefinitionListResponse { data: PriceDefinitionResource[]; meta: MarketPageMeta }
export interface CapacityPlanResponse { data: CapacityPlanDetailResource; meta: ResponseMeta }
export interface CapacityPlanListResponse { data: CapacityPlanResource[]; meta: MarketPageMeta }

export type CommerceOrderStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "COMMITTED" | "REJECTED" | "CANCELLED";
export type CommerceOrderLineStatus = "ACTIVE" | "REMOVED";
export type CommerceCapacityReservationStatus = "ACTIVE" | "RELEASED";

export interface CreateCommerceOrderRequest {
  customerPartyId: string;
  customerReference?: string | null;
  orderPurpose: string;
  currencyCode: string;
  ownerMemberId: string;
}
export interface UpdateCommerceOrderRequest {
  customerPartyId?: string;
  customerReference?: string | null;
  orderPurpose?: string;
  ownerMemberId?: string;
}
export interface AddCommerceOrderLineRequest {
  priceDefinitionId: string;
  capacityPlanId: string;
  unitQuantity: string;
  capacityQuantity: string;
}
export interface UpdateCommerceOrderLineRequest {
  lineExpectedVersion: number;
  priceDefinitionId?: string;
  capacityPlanId?: string;
  unitQuantity?: string;
  capacityQuantity?: string;
}
export interface RemoveCommerceOrderLineRequest { lineExpectedVersion: number }
export interface CommerceOrderReasonRequest { reason: string }

export interface CommerceOrderResource {
  id: string;
  customerPartyId: string;
  customerReference: string | null;
  currencyCode: string;
  totalAmountMinor: string;
  activeLineCount: number;
  status: CommerceOrderStatus;
  ownerMemberId: string;
  version: number;
  committedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceOrderLineResource {
  id: string;
  orderId: string;
  lineNo: number;
  offerId: string;
  priceDefinitionId: string;
  capacityPlanId: string;
  unitQuantity: string;
  capacityQuantity: string;
  currencyCode: string;
  unitAmountMinor: string;
  lineAmountMinor: string;
  status: CommerceOrderLineStatus;
  version: number;
  sourceSnapshotHash: string;
  lineContentHash: string;
  removedAt: string | null;
}
export interface CommerceCapacityReservationResource {
  id: string;
  orderId: string;
  orderLineId: string;
  capacityPlanId: string;
  capacityModel: CapacityModel;
  capacityUnitKey: string;
  reservedQuantity: string;
  status: CommerceCapacityReservationStatus;
  version: number;
  reservationHash: string;
  releasedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceOrderDetailResource extends CommerceOrderResource {
  orderPurpose: string;
  orderContentHash: string;
  reviewedByMemberId: string | null;
  reviewReason: string | null;
  rejectedAt: string | null;
  cancellationReason: string | null;
  lines: CommerceOrderLineResource[];
  capacityReservations: CommerceCapacityReservationResource[];
}
export interface CommerceOrderCommandResponse {
  data: {
    id: string;
    resourceType: "COMMERCE_ORDER" | "COMMERCE_ORDER_LINE";
    status: string;
    version: number;
    orderId: string;
    orderContentHash: string;
    lineId: string | null;
    lineVersion: number | null;
    reservationCount: number;
  };
  meta: ResponseMeta;
}
export interface CommerceOrderResponse { data: CommerceOrderDetailResource; meta: ResponseMeta }
export interface CommerceOrderListResponse { data: CommerceOrderResource[]; meta: MarketPageMeta }
export interface CommerceCapacityReservationResponse { data: CommerceCapacityReservationResource; meta: ResponseMeta }
export interface CommerceCapacityReservationListResponse { data: CommerceCapacityReservationResource[]; meta: ResponseMeta }

export type CommerceAdapterDispatchStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "QUEUED" | "CANCELLED";
export type CommerceAdapterDispatchLineStatus = "ACTIVE" | "REMOVED";
export type CommerceExecutionTicketStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "UNKNOWN" | "RECONCILED_SUCCEEDED" | "RECONCILED_FAILED" | "CANCELLED";
export interface CreateCommerceAdapterDispatchRequest { orderId: string; adapterRequestId: string; dispatchKey: string; operationKey: string; targetKey: string; dispatchParameters: Record<string, unknown>; ownerMemberId: string }
export interface UpdateCommerceAdapterDispatchRequest { dispatchKey?: string; operationKey?: string; targetKey?: string; dispatchParameters?: Record<string, unknown>; ownerMemberId?: string }
export interface AddCommerceAdapterDispatchLineRequest { orderLineId: string }
export interface RemoveCommerceAdapterDispatchLineRequest { lineExpectedVersion: number }
export interface CommerceAdapterDispatchReasonRequest { reason: string }
export interface CommerceAdapterDispatchResource {
  id: string; orderId: string; adapterRequestId: string; dispatchKey: string; operationKey: string; targetKey: string; ownerMemberId: string; status: CommerceAdapterDispatchStatus; version: number; approvedAt: string | null; queuedAt: string | null; cancelledAt: string | null; createdAt: string; updatedAt: string;
}
export interface CommerceAdapterDispatchLineResource {
  id: string; dispatchId: string; orderLineId: string; reservationId: string; lineNo: number; orderLineVersion: number; orderLineStatus: CommerceOrderLineStatus; orderLineSourceSnapshotHash: string; orderLineContentHash: string; reservationVersion: number; reservationStatus: CommerceCapacityReservationStatus; reservationHash: string; adapterRequestId: string; dispatchLineHash: string; status: CommerceAdapterDispatchLineStatus; version: number; removedAt: string | null; createdAt: string; updatedAt: string;
}
export interface CommerceExecutionTicketResource {
  id: string; dispatchId: string; ticketKey: string; status: CommerceExecutionTicketStatus; version: number; dispatchVersion: number; dispatchContentHash: string; dispatchManifestHash: string; ticketHash: string; queuedAt: string; cancelledAt: string | null; cancellationReason: string | null; createdAt: string; updatedAt: string;
}

export type CommerceExecutionAttemptStatus = "CLAIMED" | "IN_FLIGHT" | "SUCCEEDED" | "FAILED" | "UNKNOWN";
export interface CommerceExecutionAttemptResource {
  id: string;
  ticketId: string;
  dispatchId: string;
  executionProfileId: string;
  executionProfileVersion: number;
  status: CommerceExecutionAttemptStatus;
  version: number;
  requestBodyHash: string | null;
  requestBytes: number | null;
  networkStartedAt: string | null;
  responseStatusCode: number | null;
  responseBodyHash: string | null;
  responseBytes: number | null;
  externalReference: string | null;
  resultCode: string | null;
  claimedAt: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceExecutionAttemptResponse {
  data: CommerceExecutionAttemptResource;
  meta: ResponseMeta;
}
export type CommerceExecutionAttemptCommandResponse = CommerceExecutionAttemptResponse;

export type CommerceExecutionReconciliationCaseStatus = "OPEN" | "RESOLVED_SUCCEEDED" | "RESOLVED_FAILED";
export type CommerceExecutionReconciliationEvidenceSourceType = "PARTNER_PORTAL" | "PARTNER_SUPPORT" | "INTERNAL_SYSTEM" | "OPERATOR_OBSERVATION";
export type CommerceExecutionReconciliationObservedOutcome = "SUCCEEDED" | "FAILED" | "NOT_FOUND" | "INDETERMINATE";
export type CommerceExecutionReconciliationResolutionCode = "CONFIRMED_SUCCEEDED" | "CONFIRMED_FAILED";
export interface RecordCommerceExecutionReconciliationEvidenceRequest {
  sourceType: CommerceExecutionReconciliationEvidenceSourceType;
  observedOutcome: CommerceExecutionReconciliationObservedOutcome;
  observedAt: string;
  externalReference?: string | null;
  sourceReference: string;
  summary: string;
}
export interface ResolveCommerceExecutionReconciliationCaseRequest {
  outcome: "SUCCEEDED" | "FAILED";
  resolutionReason: string;
  resolvedExternalReference?: string | null;
}
export interface CommerceExecutionReconciliationCaseResource {
  id: string;
  ticketId: string;
  attemptId: string;
  status: CommerceExecutionReconciliationCaseStatus;
  version: number;
  evidenceCount: number;
  evidenceSetHash: string;
  resolutionCode: CommerceExecutionReconciliationResolutionCode | null;
  resolutionReason: string | null;
  resolvedExternalReference: string | null;
  openedAt: string;
  resolvedAt: string | null;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceExecutionReconciliationEvidenceResource {
  id: string;
  caseId: string;
  sourceType: CommerceExecutionReconciliationEvidenceSourceType;
  observedOutcome: CommerceExecutionReconciliationObservedOutcome;
  observedAt: string;
  externalReference: string | null;
  sourceReference: string;
  summary: string;
  version: 1;
  contentHash: string;
  createdAt: string;
}
export interface CommerceExecutionReconciliationCaseResponse { data: CommerceExecutionReconciliationCaseResource; meta: ResponseMeta }
export interface CommerceExecutionReconciliationEvidenceCommandResponse { data: CommerceExecutionReconciliationEvidenceResource; meta: ResponseMeta & { caseVersion: number; evidenceSetHash: string } }
export interface CommerceExecutionReconciliationEvidenceListResponse { data: CommerceExecutionReconciliationEvidenceResource[]; meta: ResponseMeta & { caseVersion: number; evidenceSetHash: string } }

export type CommerceExecutionRetryAuthorizationStatus = "OPEN" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "REVOKED" | "CONSUMED";
export type CommerceExecutionRetryEvidenceSourceType = "PARTNER_PORTAL" | "PARTNER_SUPPORT" | "INTERNAL_SYSTEM" | "OPERATOR_OBSERVATION";
export type CommerceExecutionRetrySafetyClaim = "REMOTE_CONFIRMED_NOT_APPLIED" | "REMOTE_CONFIRMED_APPLIED" | "REMOTE_STATE_UNKNOWN";
export type CommerceExecutionRetrySafetyBasis = "PARTNER_CONFIRMED_NOT_APPLIED";
export interface RecordCommerceExecutionRetryEvidenceRequest {
  sourceType: CommerceExecutionRetryEvidenceSourceType;
  safetyClaim: CommerceExecutionRetrySafetyClaim;
  observedAt: string;
  externalReference?: string | null;
  sourceReference: string;
  summary: string;
}
export interface SubmitCommerceExecutionRetryAuthorizationRequest { submissionReason: string }
export interface ReviewCommerceExecutionRetryAuthorizationRequest { decision: "APPROVE" | "REJECT"; reviewReason: string }
export interface RevokeCommerceExecutionRetryAuthorizationRequest { revocationReason: string }
export interface ConsumeCommerceExecutionRetryAuthorizationRequest { consumptionReason: string }
export interface CommerceExecutionRetryAuthorizationResource {
  id: string;
  ticketId: string;
  attemptId: string;
  reconciliationCaseId: string;
  status: CommerceExecutionRetryAuthorizationStatus;
  version: number;
  evidenceCount: number;
  evidenceSetHash: string;
  safetyBasis: CommerceExecutionRetrySafetyBasis | null;
  submissionReason: string | null;
  reviewReason: string | null;
  revocationReason: string | null;
  consumptionReason: string | null;
  successorTicketId: string | null;
  openedAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  revokedAt: string | null;
  consumedAt: string | null;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
}
export interface CommerceExecutionRetryEvidenceResource {
  id: string;
  retryAuthorizationId: string;
  sourceType: CommerceExecutionRetryEvidenceSourceType;
  safetyClaim: CommerceExecutionRetrySafetyClaim;
  observedAt: string;
  externalReference: string | null;
  sourceReference: string;
  summary: string;
  version: 1;
  contentHash: string;
  createdAt: string;
}
export interface CommerceExecutionRetryAuthorizationResponse { data: CommerceExecutionRetryAuthorizationResource; meta: ResponseMeta }
export interface CommerceExecutionRetryEvidenceCommandResponse { data: CommerceExecutionRetryEvidenceResource; meta: ResponseMeta & { authorizationVersion: number; evidenceSetHash: string } }
export interface CommerceExecutionRetryEvidenceListResponse { data: CommerceExecutionRetryEvidenceResource[]; meta: ResponseMeta & { authorizationVersion: number; evidenceSetHash: string } }
export type CommerceExecutionTicketLineageKind = "PRIMARY" | "SUCCESSOR";
export type CommerceExecutionTicketLineageReleaseState = "RELEASED" | "HELD";
export interface CommerceExecutionTicketLineageResource {
  id: string;
  ticketId: string;
  dispatchId: string;
  kind: CommerceExecutionTicketLineageKind;
  rootTicketId: string;
  predecessorTicketId: string | null;
  retryAuthorizationId: string | null;
  generation: number;
  releaseState: CommerceExecutionTicketLineageReleaseState;
  version: number;
  releasedAt: string | null;
  releasedByMemberId: string | null;
  releaseReason: string | null;
  contentHash: string;
  createdAt: string;
}
export interface CommerceExecutionTicketLineageResponse { data: CommerceExecutionTicketLineageResource; meta: ResponseMeta }
export interface ReleaseCommerceExecutionSuccessorTicketRequest { releaseReason: string }
export interface CommerceExecutionSuccessorReleaseResource {
  ticketId: string;
  lineageId: string;
  kind: "SUCCESSOR";
  releaseState: "RELEASED";
  generation: number;
  version: 2;
  releasedAt: string;
}
export interface CommerceExecutionSuccessorReleaseResponse { data: CommerceExecutionSuccessorReleaseResource; meta: ResponseMeta }
export interface CommerceExecutionTicketSummaryResource {
  id: string; dispatchId: string; ticketKey: string; status: CommerceExecutionTicketStatus; version: number; queuedAt: string; cancelledAt: string | null; createdAt: string; updatedAt: string;
}
export interface CommerceAdapterDispatchDetailResource extends CommerceAdapterDispatchResource {
  dispatchParameters: Record<string, unknown>; orderVersion: number; orderStatus: CommerceOrderStatus; orderContentHash: string; adapterRequestVersion: number; adapterRequestStatus: CommerceAdapterRequestStatus; adapterRequestPayloadHash: string; dispatchManifestHash: string; dispatchContentHash: string; reviewedByMemberId: string | null; reviewReason: string | null; cancellationReason: string | null; lines: CommerceAdapterDispatchLineResource[]; executionTicket: CommerceExecutionTicketResource | null;
}
export interface CommerceAdapterDispatchCommandResponse {
  data: { id: string; resourceType: "COMMERCE_ADAPTER_DISPATCH" | "COMMERCE_ADAPTER_DISPATCH_LINE" | "COMMERCE_EXECUTION_TICKET"; status: string; version: number; dispatchId: string; dispatchManifestHash: string; dispatchContentHash: string; lineId: string | null; lineVersion: number | null; ticketId: string | null; ticketVersion: number | null };
  meta: ResponseMeta;
}
export interface CommerceAdapterDispatchResponse { data: CommerceAdapterDispatchDetailResource; meta: ResponseMeta }
export interface CommerceAdapterDispatchListResponse { data: CommerceAdapterDispatchResource[]; meta: MarketPageMeta }
export interface CommerceExecutionTicketResponse { data: CommerceExecutionTicketResource; meta: ResponseMeta }
export interface CommerceExecutionTicketListResponse { data: CommerceExecutionTicketSummaryResource[]; meta: MarketPageMeta }

export type CommerceExecutionProfileAuthMode = "NONE" | "BEARER_TOKEN";
export type CommerceExecutionProfileStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "DISABLED";
export interface CreateCommerceExecutionProfileRequest {
  targetKey: string; operationKey: string; host: string; path: string; authMode: CommerceExecutionProfileAuthMode; credentialRef?: string | null; requestBuilderKey: string; responseParserKey: string; requestTimeoutMs?: number; maxRequestBytes?: number; maxResponseBytes?: number; ownerMemberId: string;
}
export interface UpdateCommerceExecutionProfileRequest {
  targetKey?: string; operationKey?: string; host?: string; path?: string; authMode?: CommerceExecutionProfileAuthMode; credentialRef?: string | null; requestBuilderKey?: string; responseParserKey?: string; requestTimeoutMs?: number; maxRequestBytes?: number; maxResponseBytes?: number; ownerMemberId?: string;
}
export interface CommerceExecutionProfileReasonRequest { reason: string }
export interface CommerceExecutionProfileResource {
  id: string; targetKey: string; operationKey: string; authMode: CommerceExecutionProfileAuthMode; credentialConfigured: boolean; status: CommerceExecutionProfileStatus; version: number; contentHash: string; createdAt: string; updatedAt: string;
}
export interface CommerceExecutionProfileDetailResource extends CommerceExecutionProfileResource {
  host: string; port: 443; path: string; requestBuilderKey: string; responseParserKey: string; requestTimeoutMs: number; maxRequestBytes: number; maxResponseBytes: number; ownerMemberId: string; reviewedByMemberId: string | null; reviewReason: string | null; activatedAt: string | null; rejectedAt: string | null; disabledAt: string | null; disableReason: string | null;
}
export interface CommerceExecutionProfileCommandResponse {
  data: { id: string; resourceType: "COMMERCE_EXECUTION_PROFILE"; status: CommerceExecutionProfileStatus; version: number; contentHash: string };
  meta: ResponseMeta;
}
export interface CommerceExecutionProfileResponse { data: CommerceExecutionProfileDetailResource; meta: ResponseMeta }
export interface CommerceExecutionProfileListResponse { data: CommerceExecutionProfileResource[]; meta: MarketPageMeta }

export interface SystemInfoResponse {
  data: {
    version: string;
    environment: string;
    commit: string | null;
  };
  meta: ResponseMeta;
}
