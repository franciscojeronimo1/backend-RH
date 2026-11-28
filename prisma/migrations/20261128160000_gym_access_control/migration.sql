-- Catracas e credenciais: enums e campos aditivos.

CREATE TYPE "DeviceBrand" AS ENUM ('TOPDATA', 'CONTROLID', 'HENRY', 'GENERIC');
CREATE TYPE "DeviceConnection" AS ENUM ('TCP', 'SERIAL', 'USB');
CREATE TYPE "DeviceMode" AS ENUM ('ONLINE', 'OFFLINE');
CREATE TYPE "AccessDenialCode" AS ENUM ('OK', 'INADIMPLENTE', 'INATIVO', 'NAO_ENCONTRADO', 'FORA_DO_HORARIO', 'DUPLICADO', 'CREDENCIAL_INATIVA');
CREATE TYPE "CredentialEnrollStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'CANCELLED');

ALTER TYPE "CredentialType" ADD VALUE IF NOT EXISTS 'FACE';

ALTER TABLE "GymSettings"
  ADD COLUMN IF NOT EXISTS "accessPassbackMinutes" INTEGER NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS "accessBlockOnOverdue" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "AccessDevice"
  ADD COLUMN IF NOT EXISTS "brand" "DeviceBrand" NOT NULL DEFAULT 'GENERIC',
  ADD COLUMN IF NOT EXISTS "connection" "DeviceConnection" NOT NULL DEFAULT 'TCP',
  ADD COLUMN IF NOT EXISTS "host" TEXT,
  ADD COLUMN IF NOT EXISTS "port" INTEGER,
  ADD COLUMN IF NOT EXISTS "mode" "DeviceMode" NOT NULL DEFAULT 'ONLINE',
  ADD COLUMN IF NOT EXISTS "supportedCredentialTypes" "CredentialType"[] DEFAULT ARRAY['PASSWORD', 'CARD', 'FINGERPRINT']::"CredentialType"[];

UPDATE "AccessDevice" SET "host" = "ipAddress" WHERE "host" IS NULL AND "ipAddress" IS NOT NULL;

ALTER TABLE "MemberCredential"
  ADD COLUMN IF NOT EXISTS "fingerIndex" INTEGER;

ALTER TABLE "AccessEvent"
  ADD COLUMN IF NOT EXISTS "credentialType" "CredentialType",
  ADD COLUMN IF NOT EXISTS "denialCode" "AccessDenialCode";

CREATE TABLE IF NOT EXISTS "CredentialEnrollRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "deviceId" TEXT,
  "credentialId" TEXT,
  "requestedById" TEXT,
  "status" "CredentialEnrollStatus" NOT NULL DEFAULT 'PENDING',
  "fingerIndex" INTEGER,
  "label" TEXT,
  "errorMessage" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CredentialEnrollRequest_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CredentialEnrollRequest"
  ADD CONSTRAINT "CredentialEnrollRequest_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CredentialEnrollRequest"
  ADD CONSTRAINT "CredentialEnrollRequest_memberId_fkey"
  FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "CredentialEnrollRequest"
  ADD CONSTRAINT "CredentialEnrollRequest_deviceId_fkey"
  FOREIGN KEY ("deviceId") REFERENCES "AccessDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CredentialEnrollRequest"
  ADD CONSTRAINT "CredentialEnrollRequest_credentialId_fkey"
  FOREIGN KEY ("credentialId") REFERENCES "MemberCredential"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CredentialEnrollRequest"
  ADD CONSTRAINT "CredentialEnrollRequest_requestedById_fkey"
  FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "CredentialEnrollRequest_organizationId_status_idx"
  ON "CredentialEnrollRequest"("organizationId", "status");
CREATE INDEX IF NOT EXISTS "CredentialEnrollRequest_memberId_status_idx"
  ON "CredentialEnrollRequest"("memberId", "status");

-- Credencial PASSWORD a partir da senha legada em Member.accessCode
INSERT INTO "MemberCredential" ("id", "organizationId", "memberId", "type", "identifier", "active", "createdAt", "updatedAt")
SELECT
  gen_random_uuid()::text,
  m."organizationId",
  m."id",
  'PASSWORD'::"CredentialType",
  m."accessCode",
  true,
  NOW(),
  NOW()
FROM "Member" m
WHERE m."accessCode" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "MemberCredential" c
    WHERE c."organizationId" = m."organizationId"
      AND c."memberId" = m."id"
      AND c."type" = 'PASSWORD'::"CredentialType"
      AND c."identifier" = m."accessCode"
  );