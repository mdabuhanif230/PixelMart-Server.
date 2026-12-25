import { Router, Request, Response } from "express";
import { Types } from "mongoose";
import { User } from "../../models/user.model";
import { ApiError } from "../../utils/ApiError";
import { catchAsync } from "../../utils/catchAsync";
import { verifyToken } from "../../middleware/verifyToken";

export const notificationRouter = Router();

notificationRouter.get(
  "/",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const user = await User.findById(req.user!._id).select("notifications").lean();
    const allNotifications = user?.notifications ?? [];
    const notifications = [...allNotifications]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 30)
      .map((notification) => ({ ...notification, recipient: req.user!._id }));
    const unreadCount = allNotifications.filter((notification) => !notification.read).length;

    res.json({ success: true, notifications, unreadCount });
  })
);

notificationRouter.patch(
  "/read-all",
  verifyToken,
  catchAsync(async (req: Request, res: Response) => {
    const now = new Date();
    await User.updateOne(
      { _id: req.user!._id, "notifications.read": false },
      { $set: { "notifications.$[notification].read": true, "notifications.$[notification].updatedAt": now } },
      { arrayFilters: [{ "notification.read": false }] }
    );
    res.json({ success: true, unreadCount: 0 });
  })
);

