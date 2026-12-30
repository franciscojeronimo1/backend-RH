-- Desativação de empresas e registro do último acesso.
ALTER TABLE "Organization" ADD COLUMN "disabledAt" TIMESTAMP(3),
ADD COLUMN "lastAccessAt" TIMESTAMP(3);
