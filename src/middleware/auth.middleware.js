import jwt from "jsonwebtoken";

const getAccessSecret = () => process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;

export const authenticateUser = (req, res, next) => {
  try {
    let token = req.cookies?.authToken;
    const auth = req.headers.authorization;
    if (auth && auth.startsWith("Bearer ")) {
      token = auth.split(" ")[1];
    }

    if (!token) {
      return res.status(401).json({ success: false, error: "Authentication required", code: "NO_TOKEN" });
    }

    const decoded = jwt.verify(token, getAccessSecret());

    const userId = decoded.id || decoded.userId || decoded._id;
    if (!userId) {
      return res.status(401).json({ success: false, error: "Invalid token payload", code: "INVALID_PAYLOAD" });
    }

    req.user = { ...decoded, id: userId, _id: userId };
    req.userId = userId;
    next();
  } catch (error) {
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ success: false, error: "Token expired", code: "TOKEN_EXPIRED" });
    }
    return res.status(401).json({ success: false, error: "Invalid token", code: "INVALID_TOKEN" });
  }
};

export const authorizeAdmin = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, error: "Authentication required", code: "NO_TOKEN" });
  }
  if (req.user.role !== "admin") {
    return res.status(403).json({ success: false, error: "Admin access required", code: "ADMIN_REQUIRED" });
  }
  next();
};
