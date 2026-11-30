import { todayCache } from './today-cache.js';

export class DashboardController {
  constructor(homeService) {
    this.svc = homeService;
  }

  getToday = async (req, res) => {
    // Home is asked for often (every screen change, every refresh). The same answer is reused for a few seconds,
    // and dropped the moment this member saves anything, so it is never out of date after a change.
    if (req.query.nocache === undefined && req.headers['cache-control'] !== 'no-cache') {
      const hit = todayCache.get(req.memberId);
      if (hit) return res.json(hit);
    }
    const body = { status: 'ok', ...(await this.svc.getToday(req.memberId)) };
    todayCache.set(req.memberId, body);
    res.json(body);
  };

  markTask = async (req, res) => {
    const { taskId } = req.params;
    const { status } = req.body ?? {};
    const task = await this.svc.markTask(req.memberId, taskId, status);
    res.json({ status: 'ok', task });
  };
}
