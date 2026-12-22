-- CreateTable
CREATE TABLE "GymWorkoutPlan" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "dayOfWeek" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GymWorkoutPlan_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GymWorkoutPlan_dayOfWeek_check" CHECK ("dayOfWeek" >= 0 AND "dayOfWeek" <= 6)
);

-- CreateTable
CREATE TABLE "GymWorkoutExercise" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workoutPlanId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sets" TEXT NOT NULL,
    "reps" TEXT NOT NULL,
    "notes" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GymWorkoutExercise_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GymWorkoutPlan_memberId_dayOfWeek_key" ON "GymWorkoutPlan"("memberId", "dayOfWeek");

-- CreateIndex
CREATE INDEX "GymWorkoutPlan_organizationId_memberId_idx" ON "GymWorkoutPlan"("organizationId", "memberId");

-- CreateIndex
CREATE INDEX "GymWorkoutExercise_organizationId_workoutPlanId_idx" ON "GymWorkoutExercise"("organizationId", "workoutPlanId");

-- AddForeignKey
ALTER TABLE "GymWorkoutPlan" ADD CONSTRAINT "GymWorkoutPlan_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GymWorkoutPlan" ADD CONSTRAINT "GymWorkoutPlan_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GymWorkoutExercise" ADD CONSTRAINT "GymWorkoutExercise_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GymWorkoutExercise" ADD CONSTRAINT "GymWorkoutExercise_workoutPlanId_fkey" FOREIGN KEY ("workoutPlanId") REFERENCES "GymWorkoutPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
