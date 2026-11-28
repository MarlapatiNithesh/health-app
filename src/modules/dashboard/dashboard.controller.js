export class DashboardController {
  constructor(homeService) {
    this.svc = homeService;
  }

  getToday = async (req, res) => {
    const data = await this.svc.getToday(req.memberId);
    res.json({ status: 'ok', ...data });
  };

  markTask = async (req, res) => {
    const { taskId } = req.params;
    const { status } = req.body ?? {};
    const task = await this.svc.markTask(req.memberId, taskId, status);
    res.json({ status: 'ok', task });
  };
}
