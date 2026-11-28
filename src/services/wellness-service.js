import { withTransaction } from '../database/pool.js';

export const DEFAULT_HABITS = [
  { id: 'h1', name: 'Morning Fasting Walk', title: 'Morning Fasting Walk', desc: '15-20 min brisk pace to stimulate insulin sensitivity', time: '07:30', category: 'exercise', icon: 'walk', completed: false, streak: 0 },
  { id: 'h2', name: 'Electrolyte & Water Pacing', title: 'Electrolyte & Water Pacing', desc: '8 glasses distributed evenly before 8 PM', time: '09:00', category: 'nutrition', icon: 'water', completed: false, streak: 0 },
  { id: 'h3', name: 'Post-Meal Glycemic Walk', title: 'Post-Meal Glycemic Walk', desc: '10 min gentle pace to flatten glucose excursions', time: '13:30', category: 'exercise', icon: 'walk', completed: false, streak: 0 },
  { id: 'h4', name: 'Autonomic Breathwork', title: 'Autonomic Breathwork', desc: '5 min 4-7-8 pranayama to downregulate cortisol', time: '18:00', category: 'mind', icon: 'heart', completed: false, streak: 0 },
  { id: 'h5', name: 'Circadian Sleep Wind-Down', title: 'Circadian Sleep Wind-Down', desc: 'Screen dimming & magnesium glycinate routine', time: '22:00', category: 'sleep', icon: 'moon', completed: false, streak: 0 },
];

export const DEFAULT_CHALLENGES = [
  { id: 'c1', title: '30-Day Step Streak', desc: 'Hit 8,000+ daily steps recorded via Apple Watch or phone sensor', category: 'Daily Steps', rewardPoints: 500, participants: 'Active', icon: 'walk', daysLeft: 18, progress: 0, status: 'available' },
  { id: 'c2', title: 'Hydration Hero', desc: 'Log at least 8 glasses of pure water every day for 14 continuous days', category: 'Hydration', rewardPoints: 300, participants: 'Active', icon: 'water', daysLeft: 14, progress: 0, status: 'available' },
  { id: 'c3', title: 'Circadian Sleep Optimization', desc: 'Log 7+ hours in optimal restorative sleep zone for 7 consecutive days', category: 'Sleep Zone', rewardPoints: 400, participants: 'Active', icon: 'sleep', daysLeft: 7, progress: 0, status: 'available' },
  { id: 'c4', title: 'Glycemic Stability Week', desc: 'Maintain CGM interstitial glucose between 70-140 mg/dL postprandial', category: 'Metabolism', rewardPoints: 600, participants: 'Active', icon: 'sparkles', daysLeft: 7, progress: 0, status: 'available' },
];

export const REWARDS_CATALOG = [
  { id: 'r1', brand: 'Fitsure Hardware', title: 'Fitsure Smart Vital 2.0 Biometric & ECG Tracker', points: 1200, value: '₹3,499 Value', category: 'Smart Devices', code: 'FITSUREVITAL' },
  { id: 'r2', brand: 'Fitsure Smart Scale', title: 'Body Composition Smart Scale (BMI, Fat%, Muscle)', points: 800, value: '₹2,299 Value', category: 'Smart Devices', code: 'FITSURESCALE' },
  { id: 'r3', brand: 'Fitsure Diagnostics', title: 'Full Body Comprehensive Preventive Health Checkup', points: 500, value: '₹1,499 Value', category: 'Health Diagnostics', code: 'FITSURECHECKUP' },
  { id: 'r4', brand: 'NutriChoice Pharmacy', title: 'Flat ₹500 Off Prescription Refills & Care Plan Supplies', points: 300, value: '₹500 Cash Voucher', category: 'Pharmacy & Meds', code: 'REFILL500' },
  { id: 'r5', brand: 'Dr. MediBot VIP Access', title: 'Priority Clinical Specialist AI Consultation Pass', points: 250, value: 'VIP Status', category: 'Digital Care', code: 'MEDIBOTVIP' },
];

export class WellnessService {
  constructor(pool) {
    this.pool = pool;
  }

  #normalizeState(rawState = {}) {
    const base = rawState && typeof rawState === 'object' ? rawState : {};
    return {
      habits: Array.isArray(base.habits) ? base.habits : DEFAULT_HABITS.map((h) => ({ ...h })),
      challenges: Array.isArray(base.challenges) ? base.challenges : DEFAULT_CHALLENGES.map((c) => ({ ...c })),
      points: Number.isFinite(Number(base.points)) ? Number(base.points) : 0,
      redeemed: Array.isArray(base.redeemed) ? base.redeemed : [],
      viewedVideos: Array.isArray(base.viewedVideos) ? base.viewedVideos : [],
    };
  }

  async #mutateState(memberId, mutator) {
    return withTransaction(this.pool, async (client) => {
      const res = await client.query(
        `SELECT wellness_state AS "wellnessState" FROM members WHERE id = $1 FOR UPDATE`,
        [memberId],
      );
      if (res.rowCount === 0) {
        return null;
      }
      const state = this.#normalizeState(res.rows[0].wellnessState);
      const outcome = mutator(state);
      await client.query(
        `UPDATE members SET wellness_state = $2::jsonb, updated_at = now() WHERE id = $1`,
        [memberId, JSON.stringify(state)],
      );
      return outcome ?? state;
    });
  }

  async getState(memberId) {
    const res = await this.pool.query(
      `SELECT wellness_state AS "wellnessState" FROM members WHERE id = $1`,
      [memberId],
    );
    const raw = res.rows[0]?.wellnessState;
    const state = this.#normalizeState(raw);
    if (res.rowCount > 0 && (!raw || !Array.isArray(raw.habits) || !Array.isArray(raw.challenges))) {
      await this.pool.query(
        `UPDATE members SET wellness_state = COALESCE(wellness_state, '{}'::jsonb) || $2::jsonb WHERE id = $1`,
        [memberId, JSON.stringify(state)],
      ).catch(() => {});
    }
    return state;
  }

  async listHabits(memberId) {
    const state = await this.getState(memberId);
    return state.habits;
  }

  async addHabit(memberId, input = {}) {
    const label = String(input.name || input.title || 'New Habit').trim().slice(0, 120);
    return this.#mutateState(memberId, (state) => {
      const newHabit = {
        id: `h-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: label,
        title: label,
        desc: String(input.desc || '').slice(0, 240),
        time: String(input.time || '08:00').slice(0, 16),
        category: String(input.category || 'exercise').slice(0, 40),
        icon: String(input.icon || 'walk').slice(0, 40),
        frequency: input.frequency || 'daily',
        targetDays: input.targetDays ? Number(input.targetDays) : 7,
        completed: false,
        streak: 0,
      };
      state.habits = [newHabit, ...state.habits];
      return { habit: newHabit, habits: state.habits };
    });
  }

  async toggleHabit(memberId, habitId) {
    return this.#mutateState(memberId, (state) => {
      let pointsAwarded = 0;
      state.habits = state.habits.map((h) => {
        if (h.id !== habitId) return h;
        const nextState = !h.completed;
        if (nextState) {
          pointsAwarded = 25;
          state.points = Math.max(0, state.points + 25);
        } else {
          state.points = Math.max(0, state.points - 25);
        }
        return {
          ...h,
          completed: nextState,
          streak: nextState ? (h.streak || 0) + 1 : Math.max(0, (h.streak || 1) - 1),
        };
      });
      return { habits: state.habits, pointsAwarded, points: state.points };
    });
  }

  async listChallenges(memberId) {
    const state = await this.getState(memberId);
    return state.challenges;
  }

  async joinChallenge(memberId, challengeId) {
    return this.#mutateState(memberId, (state) => {
      state.challenges = state.challenges.map((c) => (
        c.id === challengeId ? { ...c, status: 'joined' } : c
      ));
      return { challenges: state.challenges };
    });
  }

  async completeChallenge(memberId, challengeId) {
    return this.#mutateState(memberId, (state) => {
      let earned = 0;
      state.challenges = state.challenges.map((c) => {
        if (c.id !== challengeId) return c;
        if (!c.completed) {
          earned = Number(c.rewardPoints || 300);
          state.points = Math.max(0, state.points + earned);
        }
        return { ...c, progress: 100, status: 'completed', completed: true };
      });
      return { challenges: state.challenges, pointsAwarded: earned, points: state.points };
    });
  }

  async getRewardsState(memberId) {
    const state = await this.getState(memberId);
    const points = state.points;
    return {
      points,
      tier: points >= 1000 ? 'Platinum' : points >= 500 ? 'Gold' : points >= 200 ? 'Silver' : 'Bronze',
      catalog: REWARDS_CATALOG,
      redeemed: state.redeemed,
    };
  }

  async claimReward(memberId, rewardId) {
    const reward = REWARDS_CATALOG.find((r) => r.id === rewardId);
    if (!reward) return { error: 'not_found' };

    return this.#mutateState(memberId, (state) => {
      if (state.points < reward.points) {
        return { error: 'insufficient_points', points: state.points };
      }
      state.points -= reward.points;
      const claimed = { ...reward, claimedAt: new Date().toISOString() };
      state.redeemed = [claimed, ...state.redeemed];
      return {
        reward: claimed,
        remainingPoints: state.points,
        redeemed: state.redeemed,
      };
    });
  }

  async trackVideoView(memberId, videoId) {
    return this.#mutateState(memberId, (state) => {
      let pointsAwarded = 0;
      if (videoId && !state.viewedVideos.includes(videoId)) {
        state.viewedVideos = [videoId, ...state.viewedVideos];
        pointsAwarded = 10;
        state.points += 10;
      }
      return { videoId, pointsAwarded, totalPoints: state.points };
    });
  }

  async calculateWellnessMetrics(memberId, client = this.pool) {
    const memRes = await client.query(
      `SELECT height_cm, weight_kg, timezone, wellness_updated_at FROM members WHERE id = $1`,
      [memberId],
    );
    const member = memRes.rows[0];
    const memberTz = member?.timezone || 'Asia/Kolkata';

    let todayLocalDate;
    try {
      todayLocalDate = new Intl.DateTimeFormat('en-CA', { timeZone: memberTz }).format(new Date());
    } catch {
      todayLocalDate = new Date().toISOString().split('T')[0];
    }

    let targetDate = todayLocalDate;
    const checkToday = await client.query(
      `SELECT 1 FROM timeseries WHERE member_id = $1 AND (local_date = $2::date OR (local_date IS NULL AND recorded_at::date = $2::date)) LIMIT 1`,
      [memberId, todayLocalDate],
    );
    if (checkToday.rows.length === 0) {
      const latestDateRes = await client.query(
        `SELECT COALESCE(local_date, recorded_at::date) AS local_date FROM timeseries
         WHERE member_id = $1 AND (local_date IS NOT NULL OR recorded_at IS NOT NULL)
         ORDER BY COALESCE(local_date, recorded_at::date) DESC LIMIT 1`,
        [memberId],
      );
      if (latestDateRes.rows[0]?.local_date) {
        targetDate = new Date(latestDateRes.rows[0].local_date).toISOString().split('T')[0];
      }
    }

    const activityRes = await client.query(
      `SELECT metric_type, aggregation, SUM(value) AS total_val, MAX(value) AS max_val
       FROM timeseries
       WHERE member_id = $1
         AND (local_date = $2::date OR (local_date IS NULL AND recorded_at::date = $2::date))
         AND metric_type IN ('steps', 'step_count', 'calories', 'active_calories', 'active_energy_burned', 'workout', 'active_minutes')
       GROUP BY metric_type, aggregation`,
      [memberId, targetDate],
    );

    let steps = 0;
    let activeCalories = 0;
    let workoutMins = 0;

    for (const r of activityRes.rows) {
      if (r.metric_type === 'steps' || r.metric_type === 'step_count') {
        if (r.aggregation === 'daily_total') {
          steps = Math.max(steps, Number(r.max_val || 0));
        } else {
          steps = Math.max(steps, Number(r.total_val || 0));
        }
      }
      if (r.metric_type === 'calories' || r.metric_type === 'active_calories' || r.metric_type === 'active_energy_burned') {
        activeCalories = Math.max(activeCalories, Number(r.total_val || r.max_val || 0));
      }
      if (r.metric_type === 'workout' || r.metric_type === 'active_minutes') {
        workoutMins = Math.max(workoutMins, Number(r.total_val || r.max_val || 0));
      }
    }

    let sleepMinutes = 0;
    const sleepSessionRes = await client.query(
      `SELECT sleep_total_duration_mins AS mins
       FROM sleep_sessions
       WHERE member_id = $1
         AND started_at >= now() - interval '2 days'
       ORDER BY started_at DESC LIMIT 1`,
      [memberId],
    );
    if (sleepSessionRes.rows[0]?.mins) {
      sleepMinutes = Number(sleepSessionRes.rows[0].mins);
    } else {
      const sleepTsRes = await client.query(
        `SELECT SUM(value) AS total_mins, MAX(value) AS max_mins, aggregation
         FROM timeseries
         WHERE member_id = $1
           AND metric_type = 'sleep'
           AND (local_date = $2::date OR recorded_at >= now() - interval '2 days')
         GROUP BY aggregation
         ORDER BY total_mins DESC LIMIT 1`,
        [memberId, targetDate],
      );
      if (sleepTsRes.rows[0]) {
        sleepMinutes = sleepTsRes.rows[0].aggregation === 'daily_total'
          ? Number(sleepTsRes.rows[0].max_mins)
          : Number(sleepTsRes.rows[0].total_mins);
      }
    }

    const vitalsRes = await client.query(
      `SELECT
         AVG(CASE WHEN metric_type IN ('resting_heart_rate', 'heart_rate') THEN value END) AS avg_hr,
         AVG(CASE WHEN metric_type IN ('spo2', 'blood_oxygen') THEN value END) AS avg_spo2,
         MAX(CASE WHEN metric_type IN ('hrv', 'heart_rate_variability') THEN value END) AS max_hrv
       FROM timeseries
       WHERE member_id = $1
         AND recorded_at >= now() - interval '3 days'`,
      [memberId],
    );
    const vitals = vitalsRes.rows[0] ?? {};
    const restingHr = vitals.avg_hr ? Math.round(Number(vitals.avg_hr)) : null;
    const spo2 = vitals.avg_spo2 ? Math.round(Number(vitals.avg_spo2)) : null;
    const hrv = vitals.max_hrv ? Math.round(Number(vitals.max_hrv)) : null;

    let earnedPoints = 0;
    let possiblePoints = 0;

    let activityScore = 0;
    if (steps > 0 || activeCalories > 0 || workoutMins > 0) {
      const stepPoints = Math.min(30, Math.round((steps / 10000) * 30));
      let bonusPoints = 0;
      if (activeCalories >= 300 || workoutMins >= 30) {
        bonusPoints = 5;
      } else if (activeCalories >= 150 || workoutMins >= 15) {
        bonusPoints = 3;
      } else if (steps >= 10000) {
        bonusPoints = 5;
      }
      activityScore = Math.min(35, stepPoints + bonusPoints);
      earnedPoints += activityScore;
      possiblePoints += 35;
    }

    let sleepScore = 0;
    if (sleepMinutes > 0) {
      if (sleepMinutes >= 420 && sleepMinutes <= 540) sleepScore += 25;
      else if (sleepMinutes >= 360 && sleepMinutes < 420) sleepScore += 20;
      else if (sleepMinutes >= 300 && sleepMinutes < 360) sleepScore += 14;
      else sleepScore += 8;

      if (hrv && hrv >= 40) sleepScore += 5;
      else if (hrv && hrv >= 30) sleepScore += 3;
      else if (sleepMinutes >= 420) sleepScore += 5;

      sleepScore = Math.min(30, sleepScore);
      earnedPoints += sleepScore;
      possiblePoints += 30;
    }

    let vitalsScore = 0;
    if (restingHr !== null || spo2 !== null) {
      if (restingHr !== null) {
        if (restingHr >= 50 && restingHr <= 72) vitalsScore += 15;
        else if (restingHr > 72 && restingHr <= 82) vitalsScore += 11;
        else if (restingHr > 82 && restingHr <= 95) vitalsScore += 7;
        else vitalsScore += 3;
      } else {
        vitalsScore += 11;
      }

      if (spo2 !== null) {
        if (spo2 >= 96) vitalsScore += 10;
        else if (spo2 >= 94) vitalsScore += 7;
        else vitalsScore += 3;
      } else {
        vitalsScore += 7;
      }

      vitalsScore = Math.min(25, vitalsScore);
      earnedPoints += vitalsScore;
      possiblePoints += 25;
    }

    let biometricsScore = 0;
    const heightCm = member?.height_cm != null ? Number(member.height_cm) : null;
    const weightKg = member?.weight_kg != null ? Number(member.weight_kg) : null;
    if (heightCm && weightKg) {
      biometricsScore += 5;
      const heightM = heightCm / 100;
      const bmi = weightKg / (heightM * heightM);
      if (bmi >= 18.5 && bmi <= 24.9) {
        biometricsScore += 5;
      } else if (bmi > 24.9 && bmi <= 27.5) {
        biometricsScore += 3;
      } else {
        biometricsScore += 2;
      }
      earnedPoints += biometricsScore;
      possiblePoints += 10;
    }

    let finalScore = 50;
    if (possiblePoints > 0) {
      finalScore = Math.round((earnedPoints / possiblePoints) * 100);
    }
    finalScore = Math.max(10, Math.min(100, finalScore));

    let tier = 'bronze';
    if (finalScore >= 85) tier = 'platinum';
    else if (finalScore >= 70) tier = 'gold';
    else if (finalScore >= 50) tier = 'silver';

    return {
      score: finalScore,
      overallScore: finalScore,
      tier,
      categoryScores: {
        activity: possiblePoints > 0 ? Math.round((activityScore / 35) * 100) : 50,
        sleep: sleepMinutes > 0 ? Math.round((sleepScore / 30) * 100) : 75,
        vitals: (restingHr !== null || spo2 !== null) ? Math.round((vitalsScore / 25) * 100) : 80,
        biometrics: biometricsScore > 0 ? Math.round((biometricsScore / 10) * 100) : 50,
      },
      metrics: {
        steps,
        sleepMinutes,
        activeCalories,
        workoutMins,
        restingHeartRate: restingHr,
        spo2,
        hrv,
        date: targetDate,
      },
    };
  }
}
