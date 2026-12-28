import assert from "node:assert/strict";
import { buildNewRequestEmail, buildRequestDecisionEmail } from "../src/lib/email";
import type { TimeOffRequest, UserProfile } from "../src/lib/app-data";

process.env.DATABASE_URL = "";

const {
  createTimeOffRequest,
  ensureProfile,
  getSnapshot,
  setRequestStatus,
  updateProfile
} = await import("../src/lib/app-data");

const admin: UserProfile = {
  id: "admin-id",
  authUserId: "admin-auth",
  email: "admin@example.com",
  fullName: "Admin User",
  role: "Admin",
  status: "Active",
  protectedOwner: false
};

const employee: UserProfile = {
  id: "employee-id",
  authUserId: "employee-auth",
  email: "employee@example.com",
  fullName: "Employee User",
  role: "Employee",
  status: "Active",
  protectedOwner: false
};

const request: TimeOffRequest = {
  id: "request-id",
  employeeId: employee.id,
  requestType: "PTO",
  reason: "Family appointment",
  totalRequestedHours: 4,
  totalMakeupHours: 0,
  isLateNotice: false,
  requiresMakeupPlan: false,
  status: "Pending",
  submittedAt: "2026-07-01T16:00:00.000Z",
  segments: [
    { id: "segment-id", requestId: "request-id", date: "2026-07-02", startTime: "09:00", endTime: "13:00", requestedHours: 4 }
  ],
  makeupEntries: []
};

const newRequestEmail = buildNewRequestEmail([admin], employee, request);
assert.ok(newRequestEmail);
assert.deepEqual(newRequestEmail.to, ["admin@example.com"]);
assert.equal(newRequestEmail.subject, "New LeaveFlow request from Employee User");
assert.match(newRequestEmail.text, /Family appointment/);
assert.match(newRequestEmail.text, /9:00 AM-1:00 PM/);
assert.match(newRequestEmail.text, /\/admin/);
assert.match(newRequestEmail.html, /New request submitted/);
assert.match(newRequestEmail.html, /Review in admin dashboard/);
assert.match(newRequestEmail.html, /<table[^>]*>/);
assert.match(newRequestEmail.html, /Family appointment/);
assert.match(newRequestEmail.html, /Employee User/);

const approvedEmail = buildRequestDecisionEmail(employee, {
  ...request,
  status: "Approved",
  approverEmail: "admin@example.com"
});
assert.deepEqual(approvedEmail.to, ["employee@example.com"]);
assert.equal(approvedEmail.subject, "Your LeaveFlow request was approved");
assert.match(approvedEmail.text, /Decided by: admin@example.com/);
assert.match(approvedEmail.text, /\/employee/);
assert.match(approvedEmail.html, /Request approved/);
assert.match(approvedEmail.html, /View my requests/);
assert.match(approvedEmail.html, /admin@example.com/);

const rejectedEmail = buildRequestDecisionEmail(employee, {
  ...request,
  status: "Rejected",
  approverEmail: "admin@example.com"
});
assert.equal(rejectedEmail.subject, "Your LeaveFlow request was rejected");
assert.match(rejectedEmail.text, /Your LeaveFlow request was rejected/);
assert.match(rejectedEmail.html, /Request rejected/);
assert.match(rejectedEmail.html, /Rejected/);
assert.match(rejectedEmail.html, /View my requests/);

const owner = await ensureProfile({ id: "email-owner", email: "admin@leaveflow.local", name: "Owner Admin" });
const reminderEmployee = await ensureProfile({ id: "email-employee", email: "email.employee@example.com", name: "Email Employee" });
await updateProfile(owner, reminderEmployee.id, "Employee", "Active");

const form = new FormData();
form.set("requestType", "PTO");
form.set("segmentDate", "2026-07-02");
form.set("segmentStart", "09:00");
form.set("segmentEnd", "13:00");
form.set("reason", "Reminder coverage");

await createTimeOffRequest(reminderEmployee, form);
const duplicate = await createTimeOffRequest(reminderEmployee, form);
assert.deepEqual(duplicate, { status: "duplicate" });

const snapshot = await getSnapshot();
const reminderRequest = snapshot.requests.find((item) => item.employeeId === reminderEmployee.id && item.reason === "Reminder coverage");
assert.ok(reminderRequest);
await setRequestStatus(owner, reminderRequest.id, "Approved");

console.log("Email notification tests passed.");
