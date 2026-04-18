const express = require("express");
const nodemailer = require("nodemailer");
const mongoose = require("mongoose");
const cors = require("cors");
const os = require("os-utils");
const AWS = require("aws-sdk");
require("dotenv").config();

const app = express();
app.use(cors());

const PORT = 3001;

AWS.config.update({
   accessKeyId: process.env.AWS_KEY,
secretAccessKey: process.env.AWS_SECRET,
    region: "ap-south-1"
});

const ec2 = new AWS.EC2();

mongoose.connect(process.env.MONGO_URL)
.then(() => console.log("✅ MongoDB Connected"))
.catch(err => console.log("MongoDB Error:", err.message));

// ===== SCHEMA =====
const logSchema = new mongoose.Schema({
    timestamp: Date,
    idleTime: Number,
    cost: Number,
    requests: Number,
    cpu: Number
});

const Log = mongoose.model("Log", logSchema);

// ===== STATE =====
let resource = {
    startTime: Date.now(),
    lastRequestTime: Date.now()
};

let requestCount = 0;
let currentCPU = 0;

// Separate flags (IMPORTANT FIX)
let idleAlertSent = false;
let awsAlertSent = false;

// ===== EMAIL =====
const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
       user: process.env.EMAIL,
pass: process.env.EMAIL_PASS
    }
});

const sendEmail = async (message) => {
    try {
        await transporter.sendMail({
            from: "shajivanitha@gmail.com",
            to: "yeshwanthshaji2006@gmail.com",
            subject: "⚠️ Cloud Cost Alert",
            text: message
        });
        console.log("📧 Email sent");
    } catch (err) {
        console.log("Email error:", err.message);
    }
};

// ===== TRACK REQUESTS =====
app.use((req, res, next) => {
    requestCount++;
    resource.lastRequestTime = Date.now();
    next();
});

// ===== MAIN ROUTE =====
app.get("/", (req, res) => {
    res.send("🚀 Server is working properly");
});

// ===== STATUS =====
app.get("/status", (req, res) => {
    const now = Date.now();

    const runtime = (now - resource.startTime) / 1000;
    const idleTime = (now - resource.lastRequestTime) / 1000;
    const cost = (requestCount * 0.002) + (currentCPU * runtime * 0.01);

    res.json({
        runtime: runtime.toFixed(2),
        idleTime: idleTime.toFixed(2),
        requests: requestCount,
        cpu: currentCPU.toFixed(2),
        cost: cost.toFixed(2)
    });
});

// ===== AWS INSTANCES =====
app.get("/aws-instances", async (req, res) => {
    try {
        const data = await ec2.describeInstances().promise();

        const instances = [];

        data.Reservations.forEach(r => {
            r.Instances.forEach(i => {
                instances.push({
                    id: i.InstanceId,
                    state: i.State.Name,
                    type: i.InstanceType
                });
            });
        });

        res.json(instances);

    } catch (err) {
        console.log("AWS Error:", err.message);
        res.send("AWS error");
    }
});

// ===== CPU TRACKING =====
setInterval(() => {
    os.cpuUsage((v) => {
        currentCPU = v;
    });
}, 2000);

// ===== MONITOR =====
setInterval(async () => {
    const now = Date.now();

    const runtime = (now - resource.startTime) / 1000;
    const idleTime = (now - resource.lastRequestTime) / 1000;
    const cost = (requestCount * 0.002) + (currentCPU * runtime * 0.01);

    // ===== SAVE LOG =====
    try {
        await Log.create({
            timestamp: new Date(),
            idleTime,
            cost,
            requests: requestCount,
            cpu: currentCPU
        });
    } catch (err) {
        console.log("DB Error:", err.message);
    }

    // ===== AWS DETECTION =====
    try {
        const data = await ec2.describeInstances().promise();

        let runningInstances = [];

        data.Reservations.forEach(r => {
            r.Instances.forEach(i => {
                if (i.State.Name === "running") {
                    runningInstances.push(i.InstanceId);
                }
            });
        });

        if (runningInstances.length > 0) {
            console.log("⚠️ AWS COST RISK!");

            if (!awsAlertSent) {
                await sendEmail(`⚠️ AWS COST ALERT!
Running instances:
${runningInstances.join(", ")}

Stop them to avoid charges.`);
                awsAlertSent = true;
            }
        } else {
            awsAlertSent = false;
        }

    } catch (err) {
        console.log("AWS Error:", err.message);
    }

    // ===== IDLE DETECTION =====
    if (idleTime > 10) {
        console.log("⚠️ LOCAL IDLE DETECTED");

        if (!idleAlertSent) {
            await sendEmail(`⚠️ Local Idle Detected!
Idle: ${idleTime.toFixed(2)}s
Cost: ₹${cost.toFixed(2)}`);
            idleAlertSent = true;
        }
    } else {
        idleAlertSent = false;
        console.log("✅ Active");
    }

    console.log(`💸 Cost: ₹${cost.toFixed(2)} | CPU: ${currentCPU.toFixed(2)}`);

}, 5000);
app.post("/stop-instance/:id", async (req, res) => {
    try {
        await ec2.stopInstances({
            InstanceIds: [req.params.id]
        }).promise();

        res.json({ message: "Instance stopped successfully" });

    } catch (err) {
        console.log(err);
        res.status(500).json({ error: "Failed to stop instance" });
    }
});

// ===== START SERVER =====
app.listen(PORT, () => {
    console.log(`🚀 Server running on http://127.0.0.1:${PORT}`);
});