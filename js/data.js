/* 译忆 AlignMem · data.js
 * 静态数据层：示例语料、停用词、匹配区间与复用折扣模型、界面文案。
 * 更换示例只改本文件，翻译逻辑不在此层。
 */
(function (root) {
  'use strict';

  // 示例语料：智能制造 / 工业机器人维护领域，10 组中英对照
  var DEMO_SRC = [
    'The robotic arm is calibrated before it is installed on the production line.',
    'Digital twin technology allows engineers to simulate the whole production process.',
    'The sensor collects temperature data every five seconds and sends it to the gateway.',
    'Before maintenance, the operator must switch off the power supply and lock the control cabinet.',
    'Predictive maintenance reduces unplanned downtime by about thirty percent.',
    'The digital twin is updated with real-time data from the sensor network.',
    'All the parameters are stored in the controller and can be restored after a power failure.',
    'The conveyor belt speed is adjusted automatically according to the production plan.',
    'Engineers use the simulation model to test new control strategies without stopping the line.',
    'The system records every alarm and generates a maintenance report at the end of each shift.'
  ];

  var DEMO_TGT = [
    '机械臂在安装到生产线之前需要完成校准。',
    '数字孪生技术使工程师能够对整条生产流程进行仿真。',
    '传感器每五秒采集一次温度数据，并将其发送到网关。',
    '进行保养之前，操作人员必须切断电源并锁闭控制柜。',
    '预测性维护可将非计划停机时间减少约百分之三十。',
    '数字孪生体依托传感器网络的实时数据进行更新。',
    '所有参数都存储在控制器中，断电后可以恢复。',
    '传送带速度根据生产计划自动调整。',
    '工程师利用仿真模型测试新的管控策略，而无需停线。',
    '系统记录每一次报警，并在每个班次结束时生成维护报告。'
  ];

  // 一批"待译/待检"新句段，用于演示记忆库检索与复用收益测算
  var DEMO_PENDING = [
    'The digital twin is updated with real-time data from the sensor network.',
    'Predictive maintenance reduces unplanned downtime by roughly thirty percent.',
    'All parameters are stored in the controller, so they can be restored after a power failure.',
    'Engineers use the simulation model to test new control strategies before the line is stopped.',
    'The production line was rebuilt last year with new welding robots.'
  ];

  // 英文停用词：术语候选抽取时过滤虚词
  var STOP_EN = ('a an the of to in on at by for from with without into onto over under is are was were be been being ' +
    'this that these those it its their his her our your they we you i as and or but if then than so such can could ' +
    'may might must should would will shall do does did done has have had not no nor only also very more most ' +
    'each every all any some other another same new old before after during while when where which who whom whose ' +
    'there here about above below between both through up down out off again further once because how what why ' +
    'one two three first second next last per via etc').split(' ');

  // 中文候选串过滤：含这些字符或虚词的串直接丢弃
  var STOP_ZH_CHARS = '的了着是在和与及或并而就都也很不没有可以会要被把对从到为这那有些个每其之以于中上下前后时后前之内通过进行以及即则却还被所使让等等等';
  var STOP_ZH_WORDS = ['可以', '进行', '以及', '通过', '根据', '所有', '能够', '需要', '必须', '其中', '这个', '那个', '并且', '而且', '如果', '因为', '所以', '但是', '然后', '之后', '之前', '同时', '已经', '正在', '将会', '不是', '没有', '一个', '一次', '一种'];


  // 机械/工业领域种子术语（人工整理，仅用于给候选配对加分，不自动入术语库）
  var SEED_TERMS = [
    { s: 'sensor', t: '传感器' }, { s: 'digital twin', t: '数字孪生' }, { s: 'data', t: '数据' },
    { s: 'maintenance', t: '维护' }, { s: 'predictive maintenance', t: '预测性维护' },
    { s: 'production', t: '生产' }, { s: 'production line', t: '生产线' }, { s: 'engineer', t: '工程师' },
    { s: 'control', t: '控制' }, { s: 'control cabinet', t: '控制柜' }, { s: 'controller', t: '控制器' },
    { s: 'power supply', t: '电源' }, { s: 'power failure', t: '断电' }, { s: 'gateway', t: '网关' },
    { s: 'conveyor belt', t: '传送带' }, { s: 'downtime', t: '停机时间' }, { s: 'parameter', t: '参数' },
    { s: 'alarm', t: '报警' }, { s: 'calibration', t: '校准' }, { s: 'simulation', t: '仿真' },
    { s: 'model', t: '模型' }, { s: 'strategy', t: '策略' }, { s: 'robotic arm', t: '机械臂' },
    { s: 'robot', t: '机器人' }, { s: 'temperature', t: '温度' }, { s: 'network', t: '网络' },
    { s: 'report', t: '报告' }, { s: 'operator', t: '操作人员' }, { s: 'shift', t: '班次' },
    { s: 'welding', t: '焊接' }, { s: 'process', t: '流程' }, { s: 'system', t: '系统' }
  ];

  // Trados 通行匹配区间 + 行业常用复用折扣（仅用于估算，可解释、可调整）
  var BANDS = [
    { id: 'c100', label: '100%', lo: 1.0, hi: 1.0, discount: 0.90, name: '完全匹配' },
    { id: 'c95', label: '95–99%', lo: 0.95, hi: 0.9999, discount: 0.60, name: '高匹配' },
    { id: 'c85', label: '85–94%', lo: 0.85, hi: 0.9499, discount: 0.40, name: '中匹配' },
    { id: 'c75', label: '75–84%', lo: 0.75, hi: 0.8499, discount: 0.20, name: '低匹配' },
    { id: 'c50', label: '< 75%', lo: 0.0, hi: 0.7499, discount: 0.05, name: '弱匹配' }
  ];

  // 语言方向（示例默认英译中，可切换）
  var LANGS = [
    { code: 'en', name: '英语' },
    { code: 'zh', name: '中文' },
    { code: 'ja', name: '日语' },
    { code: 'de', name: '德语' },
    { code: 'fr', name: '法语' }
  ];

  root.AM_DATA = {
    demo: { src: DEMO_SRC, tgt: DEMO_TGT, pending: DEMO_PENDING },
    stopEn: STOP_EN,
    seed: SEED_TERMS,
    stopZhChars: STOP_ZH_CHARS,
    stopZhWords: STOP_ZH_WORDS,
    bands: BANDS,
    langs: LANGS,
    version: '1.0.0'
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
