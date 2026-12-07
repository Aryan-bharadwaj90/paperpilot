require("dotenv").config();

const app = require("./app");
const connectDB = require("./config/db");

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, process.env.HOST, () => {
    console.log(`PaperPilot API listening on port ${PORT}`);
  });
});
