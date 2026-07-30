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

export interface SystemInfoResponse {
  data: {
    version: string;
    environment: string;
    commit: string | null;
  };
  meta: ResponseMeta;
}
