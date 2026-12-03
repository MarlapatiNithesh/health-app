import { ApplicationError } from '../../errors/application-error.js';
import { firstName } from '../../util/time.js';

export const BP_TARGETS = [
  { key: 'normal', label: '<120/80 (Normal)', badge: 'Optimal' },
  { key: 'elevated', label: '120-129/80 (Elevated)', badge: 'Monitor' },
  { key: 'stage1', label: '130+/80+ (Stage 1)', badge: 'Monitor' },
];
export const GLUCOSE_BENCHMARKS = [
  { key: 'normal', label: 'Normal (<100)' },
  { key: 'pre_diabetic', label: 'Pre-Diabetic (100-125)' },
  { key: 'diabetic', label: 'Diabetic (126+)' },
];
export const DIETARY_FRAMEWORKS = ['Low Glycemic (GI)', 'Cardio-Protective', 'Plant-Based', 'Keto / Low-Carb', 'Intermittent Fasting (16:8)'];
export const COMMON_EXCLUSIONS = ['No Added Sugars', 'Gluten-Free', 'Lactose Intolerant'];

const STEPS = [
  { step: 1, key: 'account', title: 'Create account' },
  { step: 2, key: 'baseline', title: 'Baseline vitals and diet' },
  { step: 3, key: 'devices', title: 'Connect sensors' },
  { step: 4, key: 'launch', title: 'Launch' },
];

const SENSOR_METRICS = ['heart_rate', 'blood_glucose'];

/** The three setup screens: "Calibrate your baseline", "Connect your sensors" and "Telemetry handoff". */
export class BaselineService {
  constructor({ nutritionRepo, alarmRepo, deviceRepo, caregiverRepo, vitalsRepo, memberRepo, now = () => new Date() }) {
    this.nutrition = nutritionRepo;
    this.alarms = alarmRepo;
    this.deviceRepo = deviceRepo;
    this.caregiverRepo = caregiverRepo;
    this.vitals = vitalsRepo;
    this.members = memberRepo;
    this.now = now;
  }

  async getBaseline(memberId) {
    const profile = await this.nutrition.getProfile(memberId);
    return {
      baseline: profile && {
        bpTarget: profile.bpTarget, glucoseBenchmark: profile.glucoseBenchmark,
        dietaryFrameworks: profile.dietaryFrameworks, allergies: profile.allergies,
        calorieTarget: profile.calorieTarget, waterTargetGlasses: profile.waterTargetGlasses,
        macroTargets: profile.macroTargets, savedAt: profile.baselineSavedAt,
      },
      options: {
        bpTargets: BP_TARGETS, glucoseBenchmarks: GLUCOSE_BENCHMARKS,
        dietaryFrameworks: DIETARY_FRAMEWORKS, commonExclusions: COMMON_EXCLUSIONS,
      },
      guardian: await this.#primaryGuardian(memberId),
    };
  }

  async saveBaseline(memberId, body) {
    const { activityLevel, goal, ...nutritionFields } = body;
    const current = await this.nutrition.getProfile(memberId);
    const hasManualTargets = nutritionFields.calorieTarget != null
      || (nutritionFields.macroTargets && Object.keys(nutritionFields.macroTargets).length > 0);
    const profile = await this.nutrition.upsertProfile(memberId, {
      ...nutritionFields,
      ...(hasManualTargets ? { targetMode: 'manual', activeDietPlanKey: null } : {}),
      allergies: [...new Set(nutritionFields.allergies)],
      dietaryFrameworks: [...new Set(nutritionFields.dietaryFrameworks)],
      baselineSavedAt: this.now(),
      onboardingStep: Math.max(current?.onboardingStep ?? 1, 3),
    });
    if ((activityLevel || goal) && this.members?.updateProfile) {
      await this.members.updateProfile(memberId, {
        ...(activityLevel ? { activityLevel } : {}),
        ...(goal ? { goal } : {}),
      }).catch(() => {});
    }
    return { baseline: profile, nextStep: STEPS[2] };
  }

  async getOnboarding(memberId) {
    const [profile, devices] = await Promise.all([this.nutrition.getProfile(memberId), this.deviceRepo.countConnectedDevices(memberId)]);
    const done = { 1: true, 2: Boolean(profile?.baselineSavedAt), 3: devices > 0, 4: Boolean(profile?.completedAt) };
    const current = STEPS.find((s) => !done[s.step])?.step ?? 4;
    return {
      completed: done[4], currentStep: current, totalSteps: 3,
      steps: STEPS.map((s) => ({ ...s, done: done[s.step], skippable: s.step === 2 || s.step === 3 })),
      connectedDevices: devices,
    };
  }

  /** "Skip for now" is allowed on both setup steps: setup can finish with nothing configured. */
  async complete(memberId) {
    await this.nutrition.upsertProfile(memberId, { completedAt: this.now(), onboardingStep: 4 });
    return { onboarding: await this.getOnboarding(memberId), handoff: await this.getHandoff(memberId) };
  }

  async getHandoff(memberId) {
    const member = await this.members.getHomeContext(memberId);
    if (!member) throw new ApplicationError('User not found', 404, 'user_not_found');
    const [profile, latest, guardian, alarm, devices, settings] = await Promise.all([
      this.nutrition.getProfile(memberId),
      this.vitals.getLatest(memberId, SENSOR_METRICS, { source: 'device' }),
      this.#primaryGuardian(memberId),
      this.alarms.getAlarmSettings(memberId),
      this.deviceRepo.countConnectedDevices(memberId),
      Promise.resolve(member.careSettings ?? {}),
    ]);
    const stream = (metric) => latest.get(metric) && { value: latest.get(metric).value, unit: latest.get(metric).unit, at: latest.get(metric).recordedAt };
    return {
      member: { name: member.fullName, firstName: firstName(member.fullName), memberCode: `FIT-${memberId.slice(0, 8).toUpperCase()}` },
      calibrated: Boolean(profile?.baselineSavedAt),
      sensors: { connected: devices, heartRate: stream('heart_rate') ?? null, glucose: stream('blood_glucose') ?? null },
      guardian: guardian && { name: guardian.name, armed: true },
      targets: {
        calorieKcal: profile?.calorieTarget ?? null,
        steps: settings.goals?.steps ?? 6000,
        waterGlasses: profile?.waterTargetGlasses ?? 8,
      },
      nextMeal: alarm?.mealWindows?.breakfast ? { mealType: 'breakfast', windowStart: alarm.mealWindows.breakfast.start } : null,
      alerts: [],
    };
  }

  async #primaryGuardian(memberId) {
    const [first] = await this.caregiverRepo.listGuardians(memberId);
    return first ? { id: first.id, name: first.name, relationship: first.relationship, accessLevel: first.accessLevel } : null;
  }
}
